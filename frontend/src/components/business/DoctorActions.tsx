import { SubmissionNote } from './FeedbackReview'
import { currentMaterials } from '@/utils/materials'
import { mockEnabled } from '@/app/config'
import { TargetVerification } from './TargetVerification'
import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { Button, Alert, Card, Checkbox, Form, Input, Modal, Tag, Select } from '@arco-design/web-react'
import { IconPlus } from '@arco-design/web-react/icon'
import {
  followupPlanService,
  followupTaskService,
  userService,
  reviewService,
  documentService,
} from '@/services'
import type { RoundView, RoundDetail, Recommendation, ReportView } from '@/contracts/clinical'
import type { Finding, FindingDetail } from '@/contracts/audit'
import { Command, commentField, reasonField } from '@/components/forms/Command'
import { PeriodInput } from '@/components/forms/PeriodInput'
import { Info, Status } from '@/components/common/Views'
import { useAction, useData } from '@/hooks/data'
import { useCan, useMe } from '@/stores/session'
import { periodText } from '@/utils/period'
import type { Period } from '@/contracts/base'

type RegistrationRound = RoundView & Pick<RoundDetail, 'bookingChoices'>

function BookingHint({ round: r }: { round: RegistrationRound }) {
  const me = useMe()
  const readable = me.permissions.includes('appointment.read')
  const selected = r.appointments.find((a) => a.status === 'BOOKED')
  // Detail already has matching choices. The compact list and finding load
  // only the open dialog's round, without fetching an appointments page.
  const lookup = useData(
    'round',
    () => followupPlanService.getById(r.id, { includeBookingChoices: '1' }),
    [r.id, 'bookingChoices'],
    !mockEnabled &&
      readable &&
      me.permissions.includes('followup.plan') &&
      me.permissions.includes('followup.read') &&
      !selected &&
      !r.bookingChoices,
  )
  if (!readable) return <>登记时由系统核对预约，请与有权查看的医护人员核实。</>
  const booked = selected ?? lookup.data?.appointments.find((a) => a.status === 'BOOKED')
  if (booked)
    return (
      <>
        已选定 {booked.date} {booked.slot} · {booked.hospital}
      </>
    )
  const choices = r.bookingChoices ?? lookup.data?.bookingChoices
  if (!choices) return <>{lookup.isFetching ? '正在核对预约…' : '登记时由系统重新核对匹配预约'}</>
  if (!choices.length) return <>暂无匹配预约，可先登记任务。提交时将重新核对。</>
  if (choices.length > 1)
    return (
      <span className="warning-text">
        有 {choices.length} 条匹配预约，请先
        {r.bookingChoices ? (
          '关闭本窗口，在本轮详情'
        ) : (
          <Link to={'/doctor/followups/' + r.id}>打开本轮详情</Link>
        )}
        选择“核实匹配预约”，选定后再登记。
      </span>
    )
  const [only] = choices
  return (
    <>
      唯一匹配 · {only.date} {only.slot} · {only.hospital}。登记时重新核实，仍唯一匹配则自动关联。
    </>
  )
}

export function Register({
  round: r,
  finding: f,
  compact,
}: {
  round: RegistrationRound
  finding?: Finding
  compact?: boolean
}) {
  const navigate = useNavigate(),
    can = useCan('followup.register')
  if (!can || r.task || r.status !== 'OPEN' || r.plan.status !== 'ACTIVE') return null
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
      success={mockEnabled ? '已登记执行任务' : '已登记任务，尚未发布。请分派护士并核对公开安排。'}
      done={() => navigate('/doctor/followups/' + r.id)}
    >
      <Info
        items={[
          ['患者', r.patient.name],
          ['复查对象', r.target.label + ' · ' + r.target.identifier],
          ['有效计划', periodText(r.plan.period) + ' · ' + r.plan.exam],
          ['既有预约', <BookingHint round={r} />],
          ...(!mockEnabled
            ? [['登记后', '由科室值守，需另行分派护士和发布给患者'] as [string, string]]
            : []),
        ]}
      />
    </Command>
  )
}
export function Assign({ r, compact }: { r: RoundView; compact?: boolean }) {
  const can = useCan('followup.assign'),
    t = r.task
  const me = useMe()
  const nurses = useData('nurses', () => userService.staffOptions('NURSE'), null, can && !!t && !t.ownerId)
  if (!can || !t || t.ownerId || r.status !== 'OPEN') return null
  if (
    !mockEnabled &&
    (t.assignedId || t.requiresCoordination) &&
    (!me.permissions.includes('patient.transfer') ||
      !me.managedDepartments.includes(r.patient.departmentId))
  )
    return <Tag>待科室协调人重派</Tag>
  const options =
    nurses.data?.items
      .filter((n) => n.departmentId === r.patient.departmentId && n.id !== t.assignedId)
      .map((n) => ({ value: n.id, label: n.name + ' · ' + n.departmentName })) ?? []
  return (
    <Command
      type={compact ? 'text' : 'primary'}
      label={t.assignedId || t.requiresCoordination ? '重新分派' : '分派护士'}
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
  const [snapshot, setSnapshot] = useState(r)
  const canRead = useCan('report.read')
  const sources = useData(
    'amend-sources',
    () => documentService.forPatient(r.patientId),
    r.patientId,
    open && !mockEnabled && canRead,
  )
  const [form] = Form.useForm()
  if (!allowed || r.status !== 'OPEN' || r.plan.status !== 'ACTIVE') return null
  return (
    <>
      <Button
        onClick={() => {
          setSnapshot(r)
          setOpen(true)
        }}
      >
        变更计划
      </Button>
      <Modal
        title="变更本轮计划"
        visible={open}
        onCancel={() => setOpen(false)}
        unmountOnExit
        confirmLoading={action.busy}
        onOk={() => form.submit()}
      >
        {!mockEnabled && snapshot.published && (
          <Alert
            className="mb"
            type="warning"
            content="保存会停止公开旧版。任务保留，新计划需重新发布，患者需再次确认。"
          />
        )}
        <Form
          layout="vertical"
          form={form}
          initialValues={{
            period: snapshot.plan.period,
            requirements: snapshot.plan.requirements,
            comment: '',
          }}
          onSubmit={(b) =>
            action.run(
              () =>
                followupPlanService.amend(snapshot.id, {
                  expectedVersion: snapshot.version,
                  period: b.period,
                  requirements: b.requirements,
                  comment: b.comment,
                  sourceVersionId: b.sourceVersionId || null,
                }),
              '本轮计划已更新',
              () => setOpen(false),
            )
          }
        >
          <Form.Item field="period" label="有效时间" rules={[{ required: true }]}>
            <PeriodInput />
          </Form.Item>
          <Form.Item field="requirements" label="医疗要求（发布后患者可见）" rules={[{ required: true }]}>
            <Input.TextArea />
          </Form.Item>
          {!mockEnabled && canRead && (
            <Form.Item field="sourceVersionId" label="新的依据版本">
              <Select
                placeholder="保留原依据，原件更正时请重新选择"
                allowClear
                loading={sources.isLoading}
                options={sources.data?.items
                  .filter(
                    (d) =>
                      d.status === 'VERIFIED' &&
                      (!d.current.targetIds.length || d.current.targetIds.includes(r.targetId)),
                  )
                  .map((d) => ({
                    value: d.current.id,
                    label: d.code + ' · V' + d.current.version + ' · ' + d.examDate,
                  }))}
              />
            </Form.Item>
          )}
          <Form.Item field="comment" label="变更原因" rules={[{ required: true }]}>
            <Input.TextArea placeholder="请输入医疗依据或会诊意见" />
          </Form.Item>
        </Form>
        <Alert content="保留原轮次与旧计划版本。已有预约如需调整，应单独协调。" />
      </Modal>
    </>
  )
}
export function Supplement({ r, reports, f }: { r: RoundView; reports: ReportView[]; f?: FindingDetail }) {
  const allowed = useCan('report.medicalReview')
  if (
    !allowed ||
    !r.task ||
    !['IN_PROGRESS', 'PENDING_REVIEW'].includes(r.task.status) ||
    r.task.needsSupplement
  )
    return null
  const options = currentMaterials(reports)
    .filter((d) => !f || f.extractions.some((item) => item.versionId === d.current.id))
    .map((d) => ({
      value: d.current.id,
      label: d.code + ' · V' + d.current.version + ' · ' + d.examDate,
    }))
  if (f && !options.length && !mockEnabled) return null
  return (
    <Command
      label="要求补证"
      status="warning"
      fields={[
        ...(options.length
          ? [
              {
                key: 'version',
                label: '需补充的报告',
                options,
                initial: options.length === 1 ? options[0].value : undefined,
              },
            ]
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
    >
      {options.length > 1 && <p>本轮有多份材料，请按报告号和版次选择需要补充的原件。</p>}
      补证仅限同一次检查。医院、检查日期或任务关联有误时，请先核实登记。
    </Command>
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
  const human = mockEnabled
    ? r.reviews.some(
        (x) =>
          x.decision === 'CONFIRM_TARGET' &&
          x.doctorId === me.id &&
          versions.length > 0 &&
          versions.length === materials.length &&
          versions.length === x.evidenceIds.length &&
          versions.every((id) => x.evidenceIds.includes(id)),
      )
    : r.verification?.current
  if (r.task?.status !== 'PENDING_REVIEW' || me.role !== 'DOCTOR') return null
  return (
    <Card title="本轮医疗审核" extra={<Status value={r.task.status}>待医生审核</Status>}>
      <SubmissionNote r={r} />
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
        {r.verification && !human && (
          <Alert type="warning" content="原核实记录不再适用，请重新核对当前目标、台账和材料版本。" />
        )}
        {!mockEnabled && checked && !human && (
          <p className="muted">请先人工核实目标和评价原句。若报告未评价原目标，请要求补证。</p>
        )}
        <div className="actions">
          <Supplement r={r} reports={r.reports} />
          {me.permissions.includes('report.medicalReview') &&
            (!mockEnabled ? (
              <TargetVerification r={r} docs={materials} disabled={!checked} />
            ) : (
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
            ))}
          {me.permissions.includes('followup.complete') && (
            <Command
              label="确认本轮完成"
              type="primary"
              disabled={!checked || (!mockEnabled && !human) || !!r.disputes?.length}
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
  round,
  f,
}: {
  rec: Recommendation
  round?: RoundView | null
  f?: Finding
}) {
  const completed = round?.status === 'COMPLETED'
  const [edit, setEdit] = useState<{
    mode: 'correct' | 'approve'
    recId: string
    version: number
    issueVersion?: number
    roundVersion?: number
  }>()
  const mode = edit?.mode
  const stale =
    !!edit &&
    (edit.recId !== rec.id ||
      edit.version !== rec.version ||
      edit.issueVersion !== f?.version ||
      edit.roundVersion !== round?.version)
  const [period, setPeriod] = useState<Period | null>(rec.period),
    [comment, setComment] = useState('')
  const action = useAction(),
    me = useMe()
  const canReview = me.permissions.includes('report.medicalReview')
  const canPlan =
    canReview && me.permissions.includes('followup.plan') && me.permissions.includes('followup.register')
  function open(m: 'correct' | 'approve') {
    setPeriod(rec.period)
    setComment('')
    setEdit({
      mode: m,
      recId: rec.id,
      version: rec.version,
      issueVersion: f?.version,
      roundVersion: round?.version,
    })
  }
  async function submit() {
    if (!edit || stale || !period || !comment.trim()) return
    await action.run(
      () =>
        mode === 'correct' && f
          ? reviewService.correctRecommendation(f.id, {
              period,
              comment,
              expectedVersion: edit.issueVersion!,
            })
          : reviewService.reviewNextRound(rec.id, {
              decision: 'APPROVE_NEXT',
              period,
              comment,
              expectedVersion: edit.version,
              registration:
                !mockEnabled && completed && edit.roundVersion
                  ? { roundVersion: edit.roundVersion }
                  : undefined,
            }),
      '下一轮建议已更新',
      () => setEdit(undefined),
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
      {rec.status === 'PENDING_REVIEW' && canReview && (
        <>
          {!completed && (
            <p className="small muted">
              {mockEnabled ? '完成本轮后可确认下一轮计划。' : '可提前审核。本轮完成后再登记下一轮任务。'}
            </p>
          )}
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
            {canPlan && (
              <Button type="primary" disabled={mockEnabled && !completed} onClick={() => open('approve')}>
                审核下一轮
              </Button>
            )}
          </div>
        </>
      )}
      {!mockEnabled && canPlan && rec.status === 'CONFIRMED' && !rec.nextRoundId && completed && (
        <Button onClick={() => open('approve')}>登记已审核下一轮</Button>
      )}
      {rec.nextRoundId && <Link to={'/doctor/followups/' + rec.nextRoundId}>查看新一轮随访</Link>}
      <Modal
        visible={!!mode}
        title={
          mode === 'correct'
            ? '更正候选建议'
            : completed
              ? '确认下一轮计划并登记任务'
              : '提前审核下一轮建议'
        }
        okButtonProps={{ disabled: stale || !comment.trim() || !period }}
        onCancel={() => setEdit(undefined)}
        onOk={submit}
        confirmLoading={action.busy}
      >
        <div className="stack">
          {stale && <Alert type="warning" content="建议已更新，请关闭后重新核实" />}
          {rec.status === 'CONFIRMED' ? (
            <b>已审核 · {periodText(rec.period)}</b>
          ) : (
            <PeriodInput value={period} onChange={setPeriod} />
          )}
          <Input.TextArea
            placeholder={
              completed && mode === 'approve'
                ? '填写下一轮复查要求（发布后患者可见）'
                : '填写审核依据（仅院内记录）'
            }
            value={comment}
            onChange={setComment}
          />
        </div>
      </Modal>
    </div>
  )
}
