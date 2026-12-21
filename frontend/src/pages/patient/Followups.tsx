import { arrangementService, feedbackService } from '@/services'
import { mockEnabled } from '@/app/config'
import { useState } from 'react'
import { useCan } from '@/stores/session'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Form,
  Input,
  Pagination,
  Radio,
  Steps,
  Tag,
} from '@arco-design/web-react'
import { IconCalendar, IconRight, IconUpload } from '@arco-design/web-react/icon'
import { useAction, useData, useList } from '@/hooks/data'
import { followupPlanService, appointmentService } from '@/services'
import { Async } from '@/pages/exception/Exception'
import { Info, Blank, Status } from '@/components/common/Views'
import { Command, reasonField } from '@/components/forms/Command'
import { disputeFields, disputeOptions } from '@/components/business/FeedbackReview'
import { Attachments } from '@/components/business/Attachments'
import { fmt, periodText } from '@/utils/period'
import {
  appointmentForDisplay,
  dateText,
  progressLabel,
  receiptLabel,
  receiptNotice,
  roundPath,
  targetText,
} from './arrangement'
import { currentMaterials } from '@/utils/materials'
import type { Appointment, RoundDetail } from '@/contracts/clinical'

export function PatientFollowups() {
  const list = useList('my-followups', followupPlanService.list, { status: 'OPEN' }, true)
  return (
    <div className="stack">
      <Radio.Group
        type="button"
        className="switcher"
        value={list.params.status}
        onChange={(status) => list.filter({ status })}
        options={[
          { label: '当前随访', value: 'OPEN' },
          { label: '历史随访', value: 'COMPLETED' },
        ]}
      />
      <Async query={list.result}>
        {(d) => (
          <>
            {d.items.length ? (
              d.items.map((r) => (
                <Link key={r.id} to={roundPath(r.id)}>
                  <Card
                    title={r.plan.exam}
                    extra={
                      <Tag
                        color={
                          r.resultUnderReview
                            ? 'orangered'
                            : r.status === 'COMPLETED'
                              ? 'green'
                              : 'arcoblue'
                        }
                      >
                        {progressLabel(r)}
                      </Tag>
                    }
                  >
                    <Info
                      items={[
                        ['关注对象', targetText(r, d.items)],
                        ['复查安排', dateText(r)],
                        ['当前主管医生', r.patient.doctorName],
                        ['责任护士', r.task?.ownerName ?? '科室值守'],
                        ...(r.published
                          ? [
                              ['本版安排', r.published.receivedAt ? '已确认收到' : '请确认收到'] as [
                                string,
                                string,
                              ],
                            ]
                          : []),
                      ]}
                    />
                    <div className="between mt">
                      <span className="soft">第 {r.sequence} 轮</span>
                      <span className="teal">
                        查看详情 <IconRight />
                      </span>
                    </div>
                  </Card>
                </Link>
              ))
            ) : (
              <Card>
                <Blank text={list.params.status === 'OPEN' ? '暂无进行中的随访' : '暂无历史随访'} />
              </Card>
            )}
            {d.total > d.pageSize && <Pagination {...list.pagination} />}
          </>
        )}
      </Async>
    </div>
  )
}
function Progress({ r }: { r: RoundDetail }) {
  const ap = appointmentForDisplay(r)
  const receipt = r.published
      ? { receivedAt: r.published.receivedAt, status: r.published.receivedAt ? 'ACKNOWLEDGED' : 'PENDING' }
      : mockEnabled
        ? r.receipt
        : null,
    doc = currentMaterials(r.reports)[0],
    received = receiptLabel(r)
  const steps: [string, string | undefined | null][] = [
    ['医生发布计划', fmt(r.published?.createdAt ?? r.plan.createdAt)],
    ['安排回执', receipt?.receivedAt ? fmt(receipt.receivedAt) : receipt ? '等待确认' : '暂无本版回执'],
    ['预约登记', ap ? dateText(r) : r.appointments.length ? '原预约已取消' : null],
    ['检查登记', r.examinedAt ?? (doc?.status === 'VERIFIED' ? doc.examDate : null)],
    ['提交报告', received ?? (doc ? fmt(doc.createdAt) : null)],
    [
      '医生审核',
      r.resultUnderReview
        ? '结果待重新审核'
        : r.status === 'COMPLETED'
          ? '审核通过'
          : r.task?.status === 'PENDING_REVIEW'
            ? '正在审核'
            : r.task?.needsSupplement
              ? '需要补充材料'
              : undefined,
    ],
    ['本轮完成', r.completedAt && !r.resultUnderReview ? fmt(r.completedAt) : null],
  ]
  const index =
    r.status === 'COMPLETED' && !r.resultUnderReview
      ? 8
      : r.task?.status === 'PENDING_REVIEW' || r.resultUnderReview
        ? 6
        : received || doc || r.examinedAt || r.task?.needsSupplement
          ? 5
          : ap
            ? 4
            : receipt?.status === 'PENDING'
              ? 2
              : 3
  return (
    <Steps direction="vertical" current={index} size="small">
      {steps.map(([title, description], i) => (
        <Steps.Step
          key={title}
          title={title}
          description={description ?? '尚未登记'}
          status={
            (i === 1 && receipt?.status === 'PENDING') || !description
              ? 'wait'
              : i + 1 === index
                ? 'process'
                : 'finish'
          }
        />
      ))}
    </Steps>
  )
}
function RegistrationFeedback({ round }: { round: RoundDetail }) {
  const { task, examinedAt } = round
  const navigate = useNavigate()
  if (!task || !examinedAt || round.status === 'CANCELLED') return null
  const choices = disputeOptions(round)
  return (
    <Command
      key={task.id}
      label="反馈登记或材料问题"
      okText="发送给医护"
      fields={[{ key: 'issue', label: '问题类型', options: choices }, reasonField('核实说明')]}
      submit={({ issue, reason }) =>
        feedbackService.create({
          taskId: task.id,
          ...disputeFields(issue),
          content:
            '【' +
            choices.find((c) => c.value === issue)!.label.split(' · ')[0] +
            '】登记检查日 ' +
            examinedAt +
            '。' +
            reason,
        })
      }
      success="已发送核实请求"
      done={() => navigate('/patient/feedback?round=' + round.id)}
    >
      <p>
        {round.target.label} · 第 {round.sequence} 轮 · {round.plan.exam} · {examinedAt}
      </p>
      请按原件选择问题和报告版本。检查或报告争议可能涉及共用该依据的轮次，相关已完成结果将暂停公开并复核。普通咨询请使用「就本轮联系医护」。
    </Command>
  )
}

export function PatientRound() {
  const canBook = useCan('appointment.read'),
    canReport = useCan('report.read'),
    canContact = useCan('patient.self')
  const { id = '' } = useParams(),
    navigate = useNavigate()
  const query = useData('round', () => followupPlanService.getById(id), id)
  return (
    <Async query={query}>
      {(r) => {
        const appointment = appointmentForDisplay(r)
        const cancelled = r.appointments.filter((a) => a.status === 'CANCELLED')
        const change = r.changes.find((c) => ['PENDING', 'PROCESSING'].includes(c.status))
        const active = r.task?.status === 'IN_PROGRESS'
        const open = r.requests.find((q) => q.status === 'OPEN')
        const received = receiptNotice(r)
        return (
          <div className="stack">
            <Card title={r.plan.exam} extra={<Tag>第 {r.sequence} 轮</Tag>}>
              <Info
                items={[
                  ['复查对象', r.target.label + ' · ' + r.target.identifier],
                  ['计划时间', periodText(r.plan.period)],
                  [
                    '预约日期',
                    !canBook
                      ? '—'
                      : appointment
                        ? dateText(r) + ' ' + appointment.slot
                        : cancelled.length
                          ? '原预约已取消'
                          : '尚未预约',
                  ],
                  ['预约医院', appointment?.hospital],
                  ...cancelled.map((a): [string, string] => [
                    '已取消预约',
                    [a.date, a.slot, a.hospital].join(' · '),
                  ]),
                  ...(r.examinedAt ? [['实际检查日期', r.examinedAt] as [string, string]] : []),
                  ['当前主管医生', r.patient.doctorName],
                  ['责任护士', r.task?.ownerName ?? '科室值守'],
                  ['医生要求', r.plan.requirements],
                ]}
              />
            </Card>
            {r.published && (
              <Card title="安排回执">
                {r.published.receivedAt ? (
                  <span>已确认收到本版安排 · {fmt(r.published.receivedAt)}</span>
                ) : (
                  <Command
                    type="primary"
                    label="确认收到安排"
                    success="已确认收到本版安排"
                    submit={() =>
                      arrangementService.acknowledge(r.id, {
                        expectedVersion: r.version,
                        publicationId: r.published!.id,
                      })
                    }
                  >
                    请确认已阅读本版安排的时间、项目和要求。确认后仍需按安排复查。
                  </Command>
                )}
              </Card>
            )}
            {r.resultUnderReview && (
              <Alert
                type="warning"
                title="原结果已暂停使用"
                content="医护人员正在重新核对结案依据。请等待新的审核结果。"
              />
            )}
            {r.result && (
              <Card title="本轮随访结果" extra={<Status value={r.status} />}>
                <div className="note-box tint pre">{r.result}</div>
                <p className="soft mt">
                  {r.resultReview ? (
                    <>
                      审核医生　{r.resultReview.name} · 审核时间　{fmt(r.resultReview.at)}
                    </>
                  ) : (
                    '审核署名与时间待核实'
                  )}
                </p>
              </Card>
            )}
            {open && <Alert type="warning" title="请补充材料" content={open.reason} />}
            {change && (
              <Alert
                title={change.status === 'PENDING' ? '改期待协调' : '改期待医生审批'}
                content={'申请日期 ' + change.desiredDate + ' 尚未生效。请以当前预约为准。'}
              />
            )}
            {active &&
              !open &&
              canReport &&
              (received ? (
                <Alert {...received} />
              ) : r.examinedAt && r.materialReceipt === 'NONE' ? (
                <Alert content="已登记检查日期，本轮暂无有效材料。如已交件，请先联系医护核实。尚未交件的，请在拿到报告后上传。" />
              ) : null)}
            {r.receipt?.status === 'PENDING' && r.caseId && (
              <Link to={'/patient/cases/' + r.caseId}>
                <Alert content="您有一份关联病例单待确认，点击查看" type="info" />
              </Link>
            )}
            {r.status === 'OPEN' && (
              <>
                <div className="patient-ops">
                  {canBook && (
                    <Button
                      size="large"
                      long
                      icon={<IconCalendar />}
                      disabled={
                        !!r.examinedAt ||
                        !r.task?.appointmentId ||
                        appointment?.status !== 'BOOKED' ||
                        !active ||
                        !!change
                      }
                      onClick={() => navigate('/patient/reschedule/' + r.id)}
                    >
                      申请改期
                    </Button>
                  )}
                  {canReport && (
                    <Button
                      size="large"
                      long
                      type={received ? 'secondary' : 'primary'}
                      icon={<IconUpload />}
                      disabled={!active}
                      onClick={() => navigate('/patient/upload?round=' + id)}
                    >
                      {received ? '另交其他材料' : '上传报告'}
                    </Button>
                  )}
                </div>
                {canReport && !active && (
                  <p className="small soft">
                    {r.task?.status === 'PENDING_REVIEW'
                      ? '医生正在审核材料，请等待本轮结果。'
                      : '责任护士签收任务后可提交复查报告。'}
                  </p>
                )}
              </>
            )}
            {canContact && r.task && (
              <Link className="center" to={'/patient/feedback?round=' + r.id}>
                就本轮联系医护
              </Link>
            )}
            {canContact && <RegistrationFeedback round={r} />}
            {r.changes.map((c) => (
              <Card
                key={c.id}
                title="改期申请"
                extra={<Status value={c.status}>{c.status === 'PENDING' ? '等待协调' : null}</Status>}
              >
                <Info
                  items={[
                    ['原预约', c.originalDate],
                    ['希望日期', c.desiredDate],
                    ['申请原因', c.reason],
                    ['处理意见', c.response],
                  ]}
                />
                {change?.id === c.id && (
                  <Command
                    className="mt"
                    label="撤销申请"
                    submit={() => appointmentService.cancelChange(c.id, { expectedVersion: c.version })}
                  />
                )}
              </Card>
            ))}
            <Card title="随访进度">
              <Progress r={r} />
            </Card>
            {r.reports
              .filter((d) => ['SUPPLEMENT', 'RECHECK'].includes(d.kind))
              .map((d) => (
                <Card
                  key={d.id}
                  title={d.kind === 'SUPPLEMENT' ? '补充报告' : '复查报告'}
                  extra={<Status value={d.status} />}
                >
                  <p className="muted mb">
                    {d.code} · V{d.current.version} · {d.hospital} · {d.examDate}
                  </p>
                  <div className="pre mb">{d.current.content}</div>
                  <Attachments files={d.files} />
                </Card>
              ))}
          </div>
        )
      }}
    </Async>
  )
}
export function Reschedule() {
  const { id = '' } = useParams(),
    query = useData('round', () => followupPlanService.getById(id), id)
  return (
    <Async query={query}>
      {(r) => {
        const a = r.task?.appointment
        if (!a || r.examinedAt || a.status !== 'BOOKED' || r.task?.status !== 'IN_PROGRESS')
          return (
            <Card>
              <Blank text="暂无可改期的预约" />
            </Card>
          )
        return <RescheduleForm key={r.id} appointment={a} round={r} />
      }}
    </Async>
  )
}
function RescheduleForm({ appointment: a, round: r }: { appointment: Appointment; round: RoundDetail }) {
  const navigate = useNavigate(),
    action = useAction()
  const [original, setOriginal] = useState(a)
  const pending = r.changes.some(
    (c) => c.appointmentId === a.id && ['PENDING', 'PROCESSING'].includes(c.status),
  )
  const changed = original.id !== a.id || original.version !== a.version
  return (
    <Card title="调整复查日期">
      <div className="note-box mb">
        <Info
          items={[
            ['原预约', a.date + ' ' + a.slot],
            ['检查项目', a.exam],
            ['医院', a.hospital],
          ]}
        />
      </div>
      {pending ? (
        <Alert className="mb" content={<Link to={roundPath(r.id)}>已有申请办理中，查看进度</Link>} />
      ) : (
        changed && (
          <Alert
            className="mb"
            type="warning"
            title="原预约已更新"
            content={
              <>
                <p>
                  上次填写时的预约为 {original.date} {original.slot}。请根据最新预约核实希望日期和申请原因。
                </p>
                <Button
                  onClick={() => {
                    setOriginal(a)
                    action.clear()
                  }}
                >
                  已核实新预约
                </Button>
              </>
            }
          />
        )
      )}
      <Form
        layout="vertical"
        onSubmit={(v) =>
          !changed &&
          !pending &&
          action.run(
            () =>
              appointmentService.reschedule({
                appointmentId: original.id,
                expectedVersion: original.version,
                desiredDate: v.desiredDate,
                reason: v.reason,
                notes: v.notes ?? '',
              }),
            '申请已提交，原预约暂时保留',
            () => navigate(roundPath(r.id), { replace: true }),
          )
        }
      >
        <Form.Item
          label="希望日期"
          field="desiredDate"
          rules={[{ required: true, message: '请选择希望日期' }]}
        >
          <DatePicker
            style={{ width: '100%' }}
            defaultPickerValue={a.date}
            placeholder="选择希望日期"
            editable
          />
        </Form.Item>
        <Form.Item label="改期原因" field="reason" rules={[{ required: true, message: '请填写改期原因' }]}>
          <Input.TextArea placeholder="请输入改期原因" maxLength={500} />
        </Form.Item>
        <Form.Item label="补充说明" field="notes">
          <Input.TextArea placeholder="如有其他时间偏好，可在此补充" />
        </Form.Item>
        <Alert content="申请获批前，原预约保持不变。超出医疗计划范围需由医生审核。" />
        <Button
          long
          className="mt"
          size="large"
          loading={action.busy}
          type="primary"
          htmlType="submit"
          disabled={changed || pending}
        >
          提交申请
        </Button>
      </Form>
    </Card>
  )
}
