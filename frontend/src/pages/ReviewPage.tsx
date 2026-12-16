import { Button, Tag, Pagination, Card as Panel } from "@arco-design/web-react";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { DetailPanel } from "@/components/data/DetailPanel";
import { PageContainer } from "@/components/page/PageContainer";
import { PageState } from "@/components/PageState";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useSession } from "@/app/session";
import { useEvidence } from "@/app/queries";
import { status } from "@/features/staff/status";
import type { Row, Staff, Change } from "@/api/contracts";
import { StaffData } from "./StaffData";
function Evidence({ plan }: { plan: number }) {
  const q = useEvidence(plan);
  if (q.isError)
    return <PageState error={q.error} retry={() => void q.refetch()} />;
  if (q.isPending) return <PageState />;
  return q.data.length ? (
    <>
      {q.data.map((x) => (
        <p className="livequote" key={x.id}>
          <Tag color="arcoblue">
            {x.ref} v{x.revision}
          </Tag>
          <span>{x.body}</span>
        </p>
      ))}
    </>
  ) : (
    <p>本事项暂无关联报告</p>
  );
}
function Card({ t, data }: { t: Row; data: Staff }) {
  const { session, busy, send: command } = useSession();
  const me = data.uid,
    r = session?.role;
  const send = (action: Change["action"], n?: number) =>
    command(t.id, t.version, action, n);
  return (
    <section data-plan={t.id}>
      <Panel
        className="rl-plan"
        title={"档案 " + t.code}
        extra={<Tag color="arcoblue">{status(t)}</Tag>}
      >
        <DetailPanel
          items={[
            { key: "target", label: "随访对象", value: t.target },
            { key: "period", label: "随访轮次", value: t.period },
            {
              key: "owner",
              label: "责任归属",
              value: t.responsible || (t.task ? "科室值守队列" : "待核实"),
            },
            {
              key: "appointment",
              label: "预约",
              value: t.appointment || "尚无关联预约",
            },
          ]}
        />
        <div className="panel livepad">
          <h2>
            {r === "doctor" ? "关联文档" : "本轮安排"}
            <small>
              {t.state === "published" ? "已向患者发布" : "尚未向患者发布"}
            </small>
          </h2>
          {r === "doctor" && <Evidence plan={t.id} />}
          <div className="liveactions">
            {r === "doctor" &&
              t.source_ok &&
              t.state === "draft" &&
              t.appointment && (
                <Button
                  disabled={busy}
                  type="primary"
                  onClick={() => send("register")}
                >
                  沿用预约并补登记
                </Button>
              )}
            {r === "doctor" && t.state === "confirmed" && (
              <Button
                disabled={busy}
                type="primary"
                onClick={() => send("publish")}
              >
                发布给患者
              </Button>
            )}
            {r === "manager" &&
              t.task &&
              !t.nominee &&
              !t.owner &&
              data.nurses.map((n) => (
                <Button
                  disabled={busy}
                  type="primary"
                  key={n.uid}
                  onClick={() => send("assign", n.uid)}
                >
                  分派给{n.alias}
                </Button>
              ))}
            {t.nominee === me && (
              <Button
                disabled={busy}
                type="primary"
                onClick={() => send("sign")}
              >
                签收任务
              </Button>
            )}
            {t.owner === me && (
              <>
                <Button disabled={busy} onClick={() => send("contact")}>
                  登记已联系
                </Button>
                {!t.recipient &&
                  data.nurses.map((n) => (
                    <Button
                      disabled={busy}
                      type="primary"
                      key={n.uid}
                      onClick={() => send("offer", n.uid)}
                    >
                      转交给{n.alias}
                    </Button>
                  ))}
              </>
            )}
            {t.recipient === me && (
              <>
                <Button
                  disabled={busy}
                  type="primary"
                  onClick={() => send("accept")}
                >
                  接收转交
                </Button>
                <ConfirmDialog
                  disabled={busy}
                  label="拒绝转交"
                  question="拒绝后，任务仍由原责任人负责。"
                  onConfirm={() => send("reject")}
                />
              </>
            )}
          </div>
        </div>
      </Panel>
    </section>
  );
}
function Items({ data }: { data: Staff }) {
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const focus = params.get("plan");
  const visible = focus
    ? data.items.filter((x) => String(x.id) === focus)
    : data.items.slice((page - 1) * 5, page * 5);
  return (
    <>
      {focus && <Button onClick={() => setParams({})}>返回全部事项</Button>}
      {!visible.length && (
        <PageState
          empty={focus ? "该事项已变化或不在当前范围" : "暂无待处理事项"}
        />
      )}
      {visible.map((t) => (
        <Card key={t.id} t={t} data={data} />
      ))}
      {!focus && data.items.length > 5 && (
        <Pagination
          total={data.items.length}
          current={page}
          pageSize={5}
          onChange={setPage}
        />
      )}
    </>
  );
}

export function ReviewPage() {
  const navigate = useNavigate(),
    role = useSession().session!.role;
  return (
    <StaffData>
      {(data, refresh) => (
        <PageContainer
          title="随访核查"
          actions={
            <>
              <Button onClick={refresh}>刷新</Button>
              <Button onClick={() => navigate("/staff/" + role + "/tasks")}>
                任务清单
              </Button>
            </>
          }
        >
          <Items data={data} />
        </PageContainer>
      )}
    </StaffData>
  );
}
