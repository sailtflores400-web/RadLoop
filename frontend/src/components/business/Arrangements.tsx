import { useState } from 'react'
import { Alert, Button, Card, Checkbox, Input, Modal, Tag } from '@arco-design/web-react'
import { useCan } from '@/stores/session'
import { Command, commentField, reasonField } from '@/components/forms/Command'
import { PeriodInput } from '@/components/forms/PeriodInput'
import { arrangementService, appointmentService, caseSheetService, followupTaskService } from '@/services'
import type { RoundDetail } from '@/contracts/clinical'
import type { Period } from '@/contracts/base'
import { useAction, useData } from '@/hooks/data'
import { fmt, periodText, within } from '@/utils/period'
import { Status } from '@/components/common/Views'
import { Async } from '@/pages/exception/Exception'

export function AssignmentInbox() {
  const allowed = useCan('followup.accept')
  const inbox = useData('inbox', () => arrangementService.inbox(), null, allowed, 10000)
  if (!allowed) return null
  return (
    <Async query={inbox}>
      {(items) =>
        items.length ? (
          <Card title="待签收 · 接手后可查看档案">
            {items.map((t) => (
              <div className="between wrap note-box" key={t.id}>
                <span>
                  {t.department}　档案尾号 {t.numberSuffix}　{periodText(t.period)}
                </span>
                <div className="actions">
                  <Command
                    label="签收任务"
                    type="primary"
                    submit={() => followupTaskService.accept(t.id, { expectedVersion: t.version })}
                  >
                    签收后由您跟进联系、预约和材料核验。
                  </Command>
                  <Command
                    label="拒收"
                    fields={[reasonField()]}
                    submit={(v) =>
                      arrangementService.decline(t.id, { expectedVersion: t.version, reason: v.reason })
                    }
                  />
                </div>
              </div>
            ))}
          </Card>
        ) : (
          <></>
        )
      }
    </Async>
  )
}

export function ExamAction({ r }: { r: RoundDetail }) {
  const allowed = useCan('report.verifyMaterials')
  if (!allowed || r.task?.status !== 'IN_PROGRESS' || r.examinedAt) return null
  const task = r.task
  return (
    <Command
      label="登记已检查"
      fields={[
        { key: 'hospital', label: '检查医院' },
        { key: 'date', label: '检查日期', type: 'date' },
      ]}
      submit={(v) =>
        arrangementService.examined(task.id, {
          expectedVersion: task.version,
          hospital: v.hospital,
          date: v.date,
        })
      }
    >
      只记录检查事实。仍需提交报告并由医生核实目标。
    </Command>
  )
}

function DraftEditor({ r }: { r: RoundDetail }) {
  const [version, setVersion] = useState<number>()
  const changed = version !== undefined && version !== r.version
  const [reviewed, setReviewed] = useState<string>()
  const record = useData(
    'case',
    () => caseSheetService.getById(r.caseId!),
    r.caseId,
    version !== undefined && !!r.caseId,
  )
  const published = !!r.caseId && record.data?.status === 'PUBLISHED'
  const basis = published ? record.data?.currentVersionId : undefined
  const detached = !!r.plan.caseVersionId && !basis
  const update = detached || basis !== (r.plan.caseVersionId ?? undefined)
  const confirmation = basis ?? 'detached'
  const blocked =
    changed || !!(r.caseId && (!record.data || record.error)) || (update && reviewed !== confirmation)

  const [period, setPeriod] = useState<Period | null>(r.plan.period)
  const [requirements, setRequirements] = useState(r.plan.requirements)
  const [exam, setExam] = useState(r.plan.exam)
  const { run, busy } = useAction()
  return (
    <>
      <Button
        onClick={() => {
          setVersion(r.version)
          setReviewed(undefined)
          setPeriod(r.plan.period)
          setExam(r.plan.exam)
          setRequirements(r.plan.requirements)
        }}
      >
        编辑草稿
      </Button>
      <Modal
        title="编辑随访草稿"
        visible={version !== undefined}
        onCancel={() => setVersion(undefined)}
        confirmLoading={busy}
        okButtonProps={{ disabled: blocked || !period || !exam.trim() || !requirements.trim() }}
        onOk={() => {
          if (version === undefined || blocked) return
          return run(
            () =>
              arrangementService.edit(r.id, {
                expectedVersion: version,
                plan: {
                  patientId: r.patientId,
                  targetId: r.targetId,
                  targetLabel: r.target.label,
                  caseId: published ? r.caseId : null,
                  caseVersionId: basis,
                  exam,
                  requirements,
                  period: period!,
                  sourceVersionId: r.plan.sourceVersionId,
                },
              }),
            '草稿已更新',
            () => setVersion(undefined),
          )
        }}
      >
        <div className="stack">
          {changed && <Alert type="warning" content="草稿已更新，请关闭后重新核实" />}
          {r.caseId && record.isError && <Alert type="error" content="病例单读取失败，请关闭后重试" />}
          {update && (!r.caseId || record.data) && (
            <>
              {published ? (
                <div className="note-box">
                  <b>病例单依据已更正 · V{record.data?.current.version}</b>
                  <p className="pre">{record.data?.current.content}</p>
                  <p className="pre">{record.data?.current.opinion}</p>
                </div>
              ) : (
                <Alert
                  type="warning"
                  content="关联病例单已撤回或更改目标，保存将解除本草稿的病例单关联。"
                />
              )}
              <Checkbox
                checked={reviewed === confirmation}
                onChange={(v) => setReviewed(v ? confirmation : undefined)}
              >
                {published ? '已核对更新后的病例单依据' : '已核实解除病例单关联'}
              </Checkbox>
            </>
          )}
          <Input value={exam} onChange={setExam} />
          <PeriodInput value={period} onChange={setPeriod} />
          <Input.TextArea value={requirements} onChange={setRequirements} />
        </div>
      </Modal>
      <Command
        type="primary"
        label="确认草稿"
        fields={[commentField('确认依据')]}
        submit={(v) => arrangementService.confirm(r.id, { expectedVersion: r.version, comment: v.comment })}
      />
      <Command
        status="danger"
        label="废弃草稿"
        fields={[reasonField()]}
        submit={(v) => arrangementService.discard(r.id, { expectedVersion: r.version, reason: v.reason })}
      />
    </>
  )
}

function ChooseBooking({ r }: { r: RoundDetail }) {
  const q = useData(
    'pending-bookings',
    () => appointmentService.list({ patientId: r.patientId, status: 'BOOKED', pageSize: 200 }),
    r.patientId,
  )
  const choices =
    q.data?.items.filter(
      (a) =>
        !a.roundId && a.targetId === r.targetId && a.exam === r.plan.exam && within(r.plan.period, a.date),
    ) ?? []
  if (choices.length < (r.task ? 1 : 2)) return null
  return (
    <Command
      label="核实匹配预约"
      fields={[
        {
          key: 'choice',
          label: '本轮预约',
          options: choices.map((a) => ({ label: [a.date, a.hospital, a.slot].join(' · '), value: a.id })),
        },
        reasonField('核实依据'),
      ]}
      submit={(v) =>
        arrangementService.chooseBooking(r.id, {
          expectedVersion: r.version,
          reason: v.reason,
          appointmentId: v.choice,
        })
      }
    />
  )
}

export function PublicationActions({ r }: { r: RoundDetail }) {
  const allowed = useCan('followup.plan')
  const { published, publications } = r
  if (!allowed) return null
  return (
    <Card
      title="随访安排与发布"
      extra={<Tag color={published ? 'green' : 'gray'}>{published ? '已公开' : '未公开'}</Tag>}
    >
      {r.status === 'OPEN' && (
        <div className="actions">
          {r.plan.status === 'PENDING_REVIEW' ? (
            <DraftEditor r={r} />
          ) : (
            <>
              {!r.task?.appointmentId && !r.examinedAt && <ChooseBooking r={r} />}
              {r.task?.appointment && !within(r.plan.period, r.task.appointment.date) && (
                <span className="danger">原预约不在当前计划内，请先由护士核实实际协调结果。</span>
              )}
              {published ? (
                <Command
                  label="撤回公开安排"
                  status="warning"
                  fields={[reasonField()]}
                  submit={(v) =>
                    arrangementService.withdraw(r.id, { expectedVersion: r.version, reason: v.reason })
                  }
                >
                  撤回后患者看不到这一版安排。任务和预约继续保留。
                </Command>
              ) : (
                <Command
                  type="primary"
                  disabled={!r.task}
                  label={publications?.length ? '重新发布安排' : '发布安排'}
                  submit={() => arrangementService.publish(r.id, { expectedVersion: r.version })}
                >
                  请核对时间、检查要求和执行责任。患者需按本次发布单独回执。
                </Command>
              )}
              <Command
                status="danger"
                label="取消安排"
                fields={[
                  reasonField(),
                  commentField('未结反馈处置（患者可见）', 'feedback'),
                  commentField('外部预约及改期协调结果', 'booking'),
                  commentField('交接处置', 'handover'),
                  commentField('材料与补证处置', 'materials'),
                ]}
                submit={(v) =>
                  arrangementService.cancel(r.id, {
                    expectedVersion: r.version,
                    reason: v.reason,
                    feedback: v.feedback,
                    booking: v.booking,
                    materials: v.materials,
                    handover: v.handover,
                  })
                }
              >
                取消会终止本轮任务并停止公开。外部预约仍需另行核实。
              </Command>
            </>
          )}
        </div>
      )}
      {publications?.map((pub, i) => (
        <div key={pub.id} className="between wrap mt">
          <span>
            第 {publications.length - i} 次发布 · {fmt(pub.createdAt)}　<Status value={pub.status} />
          </span>
          <span className="muted">{pub.receivedAt ? '患者已确认 · ' + fmt(pub.receivedAt) : '未回执'}</span>
        </div>
      ))}
    </Card>
  )
}

const replyOptions = [
  { value: 'CANCELLATION_NOTICE', label: '已收到院方取消回执' },
  { value: 'ATTENDANCE_NOTICE', label: '已收到院方赴约回执' },
  { value: 'RETENTION_NOTICE', label: '已收到患者保留预约的确认' },
] as const

export function ExternalReceipt({ r }: { r: RoundDetail }) {
  const a = r.appointments.find((item) => item.verificationPending)
  if (!a) return null
  return (
    <Command
      label="登记外部协调回执"
      fields={[
        { key: 'type', label: '已核实的回执', options: [...replyOptions] },
        { key: 'source', label: '凭据来源', max: 80 },
        commentField('核实说明'),
      ]}
      submit={(v) =>
        arrangementService.recordReceipt(a.id, {
          expectedVersion: a.version,
          roundVersion: r.version,
          source: v.source,
          comment: v.comment,
          receiptType: replyOptions.find((opt) => opt.value === v.type)!.value,
        })
      }
    >
      本轮已结束，请核实外院或患者的实际回复。只登记已发生的结果，不执行外部取消，也不重启任务。
    </Command>
  )
}
