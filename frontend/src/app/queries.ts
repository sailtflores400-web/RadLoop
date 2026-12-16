import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { useSession } from "./session";
import { errorText } from "../components/PageState";
import type { DocRef } from "../api/contracts";
export function useRead<T>(path: string, enabled = true) {
  const { refresh } = useSession();
  const result = useQuery({
    queryKey: [path],
    enabled,
    queryFn: ({ signal }) => api<T>(path, undefined, signal),
  });
  useEffect(() => {
    if (Number(result.error) === 401) refresh(errorText(401));
  }, [result.error]);
  return result;
}
export function useEvidence(plan: number) {
  const { refresh } = useSession();
  const query = useQuery({
    queryKey: ["evidence", plan],
    queryFn: async ({ signal }) => {
      const d = await api<{ documents: DocRef[] }>(
        "rad/plans/" + plan,
        undefined,
        signal,
      );
      return Promise.all(
        d.documents.map(async (x) => {
          const doc = await api<DocRef & { plan: number; body: string }>(
            `rad/documents/${x.id}/versions/${x.revision}`,
            undefined,
            signal,
          );
          if (
            doc.plan !== plan ||
            doc.id !== x.id ||
            doc.revision !== x.revision ||
            doc.ref !== x.ref
          )
            throw 409;
          return doc;
        }),
      );
    },
  });
  useEffect(() => {
    if (Number(query.error) === 401) refresh(errorText(401));
  }, [query.error]);
  return query;
}
