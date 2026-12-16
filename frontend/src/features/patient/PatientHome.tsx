import { useState } from "react";
import { Input, Button } from "@arco-design/web-react";
import { IconCalendar } from "@arco-design/web-react/icon";
import { PatientLayout } from "../../layouts/Layouts";
import { useSession } from "../../app/session";
import { useRead } from "../../app/queries";
import type { Plan } from "../../api/contracts";
import { PageState } from "../../components/PageState";
export function PatientHome() {
  const { session, write, busy, send, masked, clearMask, refresh } =
    useSession();
  const [secret, setSecret] = useState("");
  const plans = useRead<Plan[]>("rad/me", !!session?.bound);
  return (
    <PatientLayout>
      {!session?.bound ? (
        <div className="pt-card livebind">
          <h2>请先核验绑定就诊档案</h2>
          <Input
            type="password"
            disabled={busy}
            id="ticket"
            placeholder="院方绑定码"
            value={secret}
            onChange={(v) => {
              setSecret(v);
              clearMask();
            }}
          />
          {masked && <p>本人档案尾号 {masked}</p>}
          <Button
            type="primary"
            disabled={busy}
            onClick={() =>
              write({
                path: "rad/bind",
                body: { ticket: secret, confirm: !!masked },
              })
            }
          >
            {masked ? "确认绑定" : "核对档案"}
          </Button>
        </div>
      ) : plans.isError ? (
        <PageState error={plans.error} retry={() => refresh()} />
      ) : plans.isPending ? (
        <PageState />
      ) : !plans.data.length ? (
        <div className="pt-card">暂无已发布的随访计划</div>
      ) : (
        plans.data.map((p) => (
          <div key={p.id}>
            <div className="pt-plan">
              <div className="pt-type">
                <IconCalendar /> {p.period} 随访
              </div>
              <h2>{p.target}</h2>
            </div>
            <div className="pt-card">
              {p.receipts.some((x) => x.kind === "ack") ? (
                <strong>已确认收到</strong>
              ) : (
                <Button
                  type="primary"
                  disabled={busy}
                  onClick={() => send(p.id, p.version, "ack")}
                >
                  确认收到
                </Button>
              )}
            </div>
          </div>
        ))
      )}
    </PatientLayout>
  );
}
