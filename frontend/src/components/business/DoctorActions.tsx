import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { Button, Alert, Card, Checkbox, Form, Input, Modal, Tag } from '@arco-design/web-react'
import { IconPlus } from '@arco-design/web-react/icon'
import { followupPlanService, followupTaskService, userService, reviewService } from '@/services'
import type { RoundView, RoundDetail, Recommendation, ReportView } from '@/contracts/clinical'
import type { Finding } from '@/contracts/audit'
import { Command, commentField, reasonField } from '@/components/forms/Command'
import { PeriodInput } from '@/components/forms/PeriodInput'
import { Info, Status } from '@/components/common/Views'
import { useAction, useData } from '@/hooks/data'
import { useCan, useMe } from '@/stores/session'
import { periodText } from '@/utils/period'
import type { Period } from '@/contracts/base'
export function Register({
  round: r,
  finding: f,
  compact,
}: {
  round: RoundView
  finding?: Finding
  compact?: boolean
}) {
  const navigate = useNavigate(),
    can = useCan('followup.register')
  if (!can || r.task || r.status !== 'OPEN') return null
  const a = r.appointments.find((x) => x.status === 'BOOKED')
  return (
    <Command
      type={compact ? 'text' : 'primary'}
      icon={compact ? undefined : <IconPlus />}
      label={f ? '确认登记' : '登记任务'}
      title="确认登记随访任务"
      fields={[commentField('登记依据', 'comment', '已核实有效计划与执行台账')]}
      submit={(v) =>
        followupTaskService.register({
          roundId: r.id,
          expectedVersion: r.version,
          planId: r.plan.id,
          comment: v.comment,
          findingId: f?.id,
          findingVersion: f?.version,
        })
      }
      success="已登记执行任务"
      done={() => navigate('/doctor/followups/' + r.id)}
    >
      <Info
        items={[
          ['患者', r.patient.name],
          ['复查对象', r.target.label + ' · ' + r.target.identifier],
          ['有效计划', periodText(r.plan.period) + ' · ' + r.plan.exam],
          ['既有预约', a ? '自动关联 ' + a.date + ' ' + a.slot : '未找到匹配预约'],
        ]}
      />
    </Command>
  )
}
export function Assign({ r, compact }: { r: RoundView; compact?: boolean }) {
  const can = useCan('followup.assign'),
    t = r.task
  const nurses = useData('nurses', () => userService.staffOptions('NURSE'), null, can && !!t && !t.ownerId)
  if (!can || !t || t.ownerId || r.status !== 'OPEN') return null
  const options =
    nurses.data?.items
      .filter((n) => n.departmentId === r.patient.departmentId && n.id !== t.assignedId)
      .map((n) => ({ value: n.id, label: n.name + ' · ' + n.departmentName })) ?? []
  return (
    <Command
      type={compact ? 'text' : 'primary'}
      label={t.assignedId ? '重新分派' : '分派护士'}
      fields={[{ key: 'nurseId', label: '接收护士', options }]}
      submit={(v) => followupTaskService.assign(t.id, { expectedVersion: t.version, nurseId: v.nurseId })}
      success="分派成功，请等待护士签收"
    >
      签收前由科室值守队列承担跟进责任。
    </Command>
  )
}
export function Amend({ r }: { r: RoundView }) {
  const [open, setOpen] = useState(false),
    action = useAction()
  const allowed = useCan('followup.plan')
  const [form] = Form.useForm()
  if (!allowed || r.status !== 'OPEN') return null
  return (
    <>
      <Button onClick={() => setOpen(true)}>变更计划</Button>
      <Modal
        title="变更本轮计划"
        visible={open}
        onCancel={() => setOpen(false)}
        unmountOnExit
        confirmLoading={action.busy}
        onOk={() => form.submit()}
      >
        <Form
          layout="vertical"
          form={form}
          initialValues={{ period: r.plan.period, requirements: r.plan.requirements, comment: '' }}
          onSubmit={(b) =>
            action.run(
              () =>
                followupPlanService.amend(r.id, {
                  expectedVersion: r.version,
                  period: b.period,
                  requirements: b.requirements,
                  comment: b.comment,
                  sourceVersionId: null,
                }),
              '本轮计划已更新',
              () => setOpen(false),
            )
          }
        >
          <Form.Item field="period" label="有效时间" rules={[{ required: true }]}>
            <PeriodInput />
          </Form.Item>
          <Form.Item field="requirements" label="医疗要求" rules={[{ required: true }]}>
            <Input.TextArea />
          </Form.Item>
          <Form.Item field="comment" label="变更原因" rules={[{ required: true }]}>
            <Input.TextArea placeholder="请输入医疗依据或会诊意见" />
          </Form.Item>
        </Form>
        <Alert content="保留原轮次与旧计划版本。已有预约如需调整，应单独协调。" />
      </Modal>
    </>
  )
}
export function currentMaterials(reports: ReportView[]) {
  return reports.filter(
    (d) =>
      ['RECHECK', 'SUPPLEMENT'].includes(d.kind) &&
      !reports.some((x) => x.supplementsVersionId === d.current.id),
  )
}
export function Supplement({ r, reports, f }: { r: RoundView; reports: ReportView[]; f?: Finding }) {
  const allowed = useCan('report.medicalReview')
  if (
    !allowed ||
    !r.task ||
    !['IN_PROGRESS', 'PENDING_REVIEW'].includes(r.task.status) ||
    r.task.needsSupplement
  )
    return null
  const options = currentMaterials(reports).map((d) => ({
    value: d.current.id,
    label: d.code + ' · V' + d.current.version + ' · ' + d.examDate,
  }))
  return (
    <Command
      label="要求补证"
      status="warning"
      fields={[
        ...(options.length
          ? [{ key: 'version', label: '需补充的报告', options, initial: options[0].value }]
          : []),
        reasonField('补证要求'),
      ]}
      submit={(v) =>
        reviewService.requestSupplement(r.id, {
          expectedVersion: r.version,
          reason: v.reason,
          reportVersionId: v.version || null,
          findingId: f?.id,
        })
      }
      success="补证要求已发送给患者和责任护士"
    />
  )
}
export function EvidenceReview({ r }: { r: RoundDetail }) {
  const me = useMe()
  const materials = currentMaterials(r.reports)
  const [selected, setSelected] = useState<string[]>([])
  const versions = materials.filter((d) => d.status === 'VERIFIED').map((d) => d.current.id)
  const checked =
    versions.length > 0 &&
    versions.length === materials.length &&
    versions.every((id) => selected.includes(id))
  const human = r.reviews.some(
    (x) => x.decision === 'CONFIRM_TARGET' && versions.every((id) => x.evidenceIds.includes(id)),
  )
  if (r.task?.status !== 'PENDING_REVIEW' || me.role !== 'DOCTOR') return null
  return (
    <Card title="本轮医疗审核" extra={<Status value={r.task.status}>待医生审核</Status>}>
      <Alert
        type="warning"
        content="核对原随访对象、报告版本和补充关系后，勾选本轮完成依据。部位不明时需要补证或人工核实。"
      />
      <div className="stack mt">
        {materials.map((d) => (
          <Checkbox
            key={d.current.id}
            disabled={d.status !== 'VERIFIED'}
            checked={selected.includes(d.current.id)}
            onChange={(v) =>
              setSelected((prev) => (v ? [...prev, d.current.id] : prev.filter((x) => x !== d.current.id)))
            }
          >
            {d.code} · V{d.current.version} · {d.examDate} · {d.hospital}
          </Checkbox>
        ))}
        {human && <Tag color="green">医生已人工核实目标关联</Tag>}
        <div className="actions">
          <Supplement r={r} reports={r.reports} />
          {me.permissions.includes('report.medicalReview') && (
            <Command
              label="人工核实目标"
              disabled={!checked}
              fields={[commentField('目标关联依据')]}
              submit={(v) =>
                reviewService.confirmTarget(r.id, {
                  expectedVersion: r.version,
                  evidenceIds: versions,
                  comment: v.comment,
                })
              }
            >
              请记录原目标与所选报告的人工核实依据，确认内容会保留在审核记录中。
            </Command>
          )}
          {me.permissions.includes('followup.complete') && (
            <Command
              label="确认本轮完成"
              type="primary"
              disabled={!checked}
              title="完成审核并发布结果"
              fields={[commentField('审核结论（患者可见）')]}
              okText="确认完成并发布"
              submit={(v) =>
                reviewService.confirmRoundCompletion(r.id, {
                  decision: 'CONFIRM_COMPLETE',
                  expectedVersion: r.version,
                  evidenceIds: versions,
                  comment: v.comment,
                })
              }
              success="本轮已完成并发布结果"
            >
              此操作将结束本轮任务，不改变下一轮建议的审核状态。
            </Command>
          )}
        </div>
      </div>
    </Card>
  )
}
export function NextReview({
  rec,
  completed,
  f,
}: {
  rec: Recommendation
  completed: boolean
  f?: Finding
}) {
  const [mode, setMode] = useState<'correct' | 'approve'>(),
    [period, setPeriod] = useState<Period | null>(rec.period),
    [comment, setComment] = useState('')
  const action = useAction(),
    me = useMe()
  function open(m: typeof mode) {
    setPeriod(rec.period)
    setComment('')
    setMode(m)
  }
  async function submit() {
    if (!period || !comment.trim()) return
    await action.run(
      () =>
        mode === 'correct' && f
          ? reviewService.correctRecommendation(f.id, { period, comment, expectedVersion: f.version })
          : reviewService.reviewNextRound(rec.id, {
              decision: 'APPROVE_NEXT',
              period,
              comment,
              expectedVersion: rec.version,
            }),
      '下一轮建议已更新',
      () => setMode(undefined),
    )
  }
  return (
    <div className="note-box">
      <div className="between">
        <b>
          {rec.exam} · {periodText(rec.period)}
        </b>
        <Status value={rec.status} />
      </div>
      <p className="pre">{rec.description}</p>
      {rec.status === 'PENDING_REVIEW' && me.permissions.includes('report.medicalReview') && (
        <>
          {!completed && <p className="small muted">完成本轮后可确认下一轮计划。</p>}
          <div className="actions mt">
            {f && me.permissions.includes('audit.review') && (
              <Button onClick={() => open('correct')}>更正建议</Button>
            )}
            <Command
              label="暂不采纳"
              fields={[reasonField('审核说明')]}
              submit={(v) =>
                reviewService.reviewNextRound(rec.id, {
                  decision: 'DISMISS_NEXT',
                  expectedVersion: rec.version,
                  comment: v.reason,
                  period: rec.period,
                })
              }
            />
            {me.permissions.includes('followup.plan') && me.permissions.includes('followup.register') && (
              <Button type="primary" disabled={!completed} onClick={() => open('approve')}>
                审核下一轮
              </Button>
            )}
          </div>
        </>
      )}
      {rec.nextRoundId && <Link to={'/doctor/followups/' + rec.nextRoundId}>查看新一轮随访</Link>}
      <Modal
        visible={!!mode}
        title={mode === 'correct' ? '更正候选建议' : '确认下一轮计划并登记任务'}
        okButtonProps={{ disabled: !comment.trim() || !period }}
        onCancel={() => setMode(undefined)}
        onOk={submit}
        confirmLoading={action.busy}
      >
        <div className="stack">
          <PeriodInput value={period} onChange={setPeriod} />
          <Input.TextArea placeholder="填写审核依据及复查要求" value={comment} onChange={setComment} />
        </div>
      </Modal>
    </div>
  )
}
