import {
  createContext,
  useContext,
  useState,
  useRef,
  useEffect,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { Alert } from "@arco-design/web-react";
import { api } from "./api";
import { roles, type Session, type Command, type Write } from "../api/contracts";
import { PageState, errorText } from "../components/PageState";

type State = {
  session: Session | null;
  busy: boolean;
  write: (op: Write) => void;
  send: Command;
  logout: () => void;
  masked: string;
  clearMask: () => void;
  refresh: (message?: string) => void;
};
const Context = createContext<State | null>(null);
export function useSession() {
  const value = useContext(Context);
  if (!value) throw Error("SessionProvider missing");
  return value;
}
export function SessionProvider({ children }: { children: ReactNode }) {
  const [generation, bump] = useState(0);
  const [notice, setNotice] = useState("");
  // No cache or pending read survives a change of identity.
  return (
    <Scope
      key={generation}
      next={(message = "") => {
        setNotice(message);
        bump((n) => n + 1);
      }}
      notice={notice}
      notify={setNotice}
    >
      {children}
    </Scope>
  );
}
type Props = {
  children: ReactNode;
  next: (message?: string) => void;
  notice: string;
  notify: (message: string) => void;
};
function Scope(p: Props) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            networkMode: "always",
            retry: false,
            refetchOnWindowFocus: false,
            refetchOnReconnect: false,
            staleTime: 0,
            gcTime: 0,
          },
          mutations: { retry: false, gcTime: 0, networkMode: "always" },
        },
      }),
  );
  useEffect(
    () => () => {
      client.clear();
    },
    [client],
  );
  return (
    <QueryClientProvider client={client}>
      <SessionGate {...p} />
    </QueryClientProvider>
  );
}
function SessionGate({ children, next, notice, notify }: Props) {
  const [masked, setMask] = useState("");
  const client = useQueryClient();
  const navigate = useNavigate();
  const active = useRef(true),
    writing = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const current = useQuery({
    queryKey: ["session"],
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      try {
        const s = await api<Session>("rad/session", undefined, signal);
        if (
          !roles.includes(s.role) ||
          typeof s.bound !== "boolean" ||
          typeof s.label !== "string"
        )
          throw 500;
        return s;
      } catch (e) {
        if (e === 401) return null;
        throw e;
      }
    },
  });
  const session = current.data ?? null;
  const refresh = (message = "") => {
    if (active.current) {
      client.cancelQueries();
      next(message);
    }
  };
  const mutation = useMutation({
    mutationFn: (op: Write) => api<{ masked?: string }>(op.path, op.body),
    onSuccess: (answer, op) => {
      if (!active.current) return;
      if (op.path === "rad/otp") {
        notify("验证码已发送至本地测试收件箱");
        return;
      }
      if (op.path === "rad/bind" && !op.body.confirm) {
        setMask(answer.masked ?? "");
        return;
      }
      if (op.path === "auth/logout")
        navigate(
          session?.role === "patient" ? "/login/patient" : "/login/staff",
          { replace: true },
        );
      refresh();
    },
    onError: (err: unknown, op) => {
      if (!active.current) return;
      if (
        session &&
        (err === 401 || err === 403 || err === 409 || op.path === "auth/logout")
      )
        refresh(errorText(err));
      else notify(errorText(err));
    },
    onSettled: () => {
      writing.current = false;
    },
  });
  function write(op: Write) {
    if (writing.current) return;
    writing.current = true;
    notify("");
    mutation.mutate(op);
  }
  const send: Command = (id, version, action, target) =>
    write({
      path: `rad/plans/${id}`,
      body: { version, action, target, key: crypto.randomUUID() },
    });
  if (current.isPending) return <PageState />;
  if (current.isError)
    return <PageState error={current.error} retry={() => refresh()} />;
  return (
    <Context.Provider
      value={{
        session,
        write,
        send,
        masked,
        clearMask: () => setMask(""),
        busy: mutation.isPending,
        logout: () => write({ path: "auth/logout", body: {} }),
        refresh,
      }}
    >
      {notice && (
        <div className="livenotice">
          <Alert
            type={notice.includes("已发送") ? "info" : "error"}
            content={notice}
            closable
            onClose={() => notify("")}
          />
        </div>
      )}
      {children}
    </Context.Provider>
  );
}
