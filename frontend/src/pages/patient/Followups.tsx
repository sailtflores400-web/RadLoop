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
  Select,
  Steps,
  Tag,
} from '@arco-design/web-react'
import { IconCalendar, IconRight, IconUpload } from '@arco-design/web-react/icon'
import { useAction, useData, useList } from '@/hooks/data'
import { followupPlanService, appointmentService, feedbackService } from '@/services'
import { Async } from '@/pages/exception/Exception'
import { Info, Blank, Status } from '@/components/common/Views'
import { Command } from '@/components/forms/Command'
import { Attachments } from '@/components/business/Attachments'
import { fmt, periodText } from '@/utils/period'
import { dateText, roundPath } from './Home'
import type { RoundDetail } from '@/contracts/clinical'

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
                      <Tag color={r.status === 'COMPLETED' ? 'green' : 'arcoblue'}>
                        {r.status === 'COMPLETED'
                          ? '已完成'
                          : r.task?.needsSupplement
                            ? '待补材料'
                            : r.task?.status === 'PENDING_REVIEW'
                              ? '医生审核中'
                              : '随访中'}
                      </Tag>
                    }
                  >
                    <Info
                      items={[
                        ['关注对象', r.target.label],
                        ['复查安排', dateText(r)],
                        ['主管医生', r.patient.doctorName],
                        ['责任护士', r.task?.ownerName ?? '待确认'],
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
  const ap = r.appointments.find((a) => a.status !== 'CANCELLED')
  const receipt = r.receipt,
    doc = r.reports.find((d) => d.kind === 'RECHECK' || d.kind === 'SUPPLEMENT')
  const steps: [string, string | undefined | null][] = [
    ['医生发布计划', fmt(r.plan.createdAt)],
    ['患者确认', receipt?.receivedAt ? fmt(receipt.receivedAt) : receipt ? '等待确认' : '无需确认'],
    ['预约登记', ap?.date],
    ['复查检查', doc?.examDate],
    ['提交报告', doc ? fmt(doc.createdAt) : null],
    [
      '医生审核',
      r.status === 'COMPLETED'
        ? '审核通过'
        : r.task?.status === 'PENDING_REVIEW'
          ? '正在审核'
          : r.task?.needsSupplement
            ? '需要补充材料'
            : undefined,
    ],
    ['本轮完成', r.completedAt ? fmt(r.completedAt) : null],
  ]
  const index =
    r.status === 'COMPLETED'
      ? 8
      : r.task?.status === 'PENDING_REVIEW'
        ? 6
        : doc
          ? 6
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
export function PatientRound() {
  const canBook = useCan('appointment.read'),
    canReport = useCan('report.read')
  const { id = '' } = useParams(),
    navigate = useNavigate()
  const query = useData('round', () => followupPlanService.getById(id), id)
  return (
    <Async query={query}>
      {(r) => {
        const appointment = r.appointments.find((a) => a.status !== 'CANCELLED')
        const change = r.changes.find((c) => ['PENDING', 'PROCESSING'].includes(c.status))
        const active = r.task?.status === 'IN_PROGRESS'
        const open = r.requests.find((q) => q.status === 'OPEN')
        return (
          <div className="stack">
            {r.resultUnderReview && (
              <Alert
                type="warning"
                title="原结果已暂停使用"
                content="报告有更正，医护人员正在重新核对。请等待新的审核结果。"
              />
            )}
            {r.result && (
              <Card title="本轮随访结果" extra={<Status value={r.status} />}>
                <div className="note-box tint pre">{r.result}</div>
                <p className="soft mt">
                  {r.patient.doctorName} · {fmt(r.completedAt)}
                </p>
              </Card>
            )}
            {open && <Alert type="warning" title="请补充材料" content={open.reason} />}
            {r.receipt?.status === 'PENDING' && r.caseId && (
              <Link to={'/patient/cases/' + r.caseId}>
                <Alert content="您有一份关联病例单待确认，点击查看" type="info" />
              </Link>
            )}
            <Card title={r.plan.exam} extra={<Tag>第 {r.sequence} 轮</Tag>}>
              <Info
                items={[
                  ['复查对象', r.target.label],
                  ['计划时间', periodText(r.plan.period)],
                  [
                    '预约日期',
                    !canBook ? '—' : appointment ? appointment.date + ' ' + appointment.slot : '尚未预约',
                  ],
                  ['检查医院', appointment?.hospital],
                  ['主管医生', r.patient.doctorName],
                  ['责任护士', r.task?.ownerName ?? '待确认'],
                  ['医生要求', r.plan.requirements],
                ]}
              />
            </Card>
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
                    {d.hospital} · {d.examDate}
                  </p>
                  <div className="pre mb">{d.current.content}</div>
                  <Attachments files={d.files} />
                  {d.checkNote && <p className="muted mt">核对意见　{d.checkNote}</p>}
                </Card>
              ))}
            {r.status === 'OPEN' && (
              <>
                <div className="patient-ops">
                  {canBook && (
                    <Button
                      size="large"
                      long
                      icon={<IconCalendar />}
                      disabled={
                        !r.task?.appointmentId || appointment?.status !== 'BOOKED' || !active || !!change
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
                      type="primary"
                      icon={<IconUpload />}
                      disabled={!active}
                      onClick={() => navigate('/patient/upload?round=' + id)}
                    >
                      上传报告
                    </Button>
                  )}
                </div>
                {canReport && !active && (
                  <p className="small soft">
                    {r.task?.status === 'PENDING_REVIEW'
                      ? '报告正在审核中。'
                      : '责任护士签收任务后可提交复查报告。'}
                  </p>
                )}
              </>
            )}
          </div>
        )
      }}
    </Async>
  )
}
export function Reschedule() {
  const { id = '' } = useParams(),
    query = useData('round', () => followupPlanService.getById(id), id),
    navigate = useNavigate(),
    action = useAction()
  return (
    <Async query={query}>
      {(r) => {
        const a = r.task?.appointment
        if (!a || a.status !== 'BOOKED' || r.task?.status !== 'IN_PROGRESS')
          return (
            <Card>
              <Blank text="暂无可改期的预约" />
            </Card>
          )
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
            <Form
              layout="vertical"
              onSubmit={(v) =>
                action.run(
                  () =>
                    appointmentService.reschedule({
                      appointmentId: a.id,
                      expectedVersion: a.version,
                      desiredDate: v.desiredDate,
                      reason: v.reason,
                      notes: v.notes ?? '',
                    }),
                  '申请已提交，原预约暂时保留',
                  () => navigate(roundPath(id), { replace: true }),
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
              <Form.Item
                label="改期原因"
                field="reason"
                rules={[{ required: true, message: '请填写改期原因' }]}
              >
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
              >
                提交申请
              </Button>
            </Form>
          </Card>
        )
      }}
    </Async>
  )
}
export function PatientFeedback() {
  const tasks = useData('feedback-rounds', () => followupPlanService.feedbackOptions())
  const list = useList('feedback', feedbackService.list)
  const [taskId, setTaskId] = useState<string>()
  const [content, setContent] = useState('')
  const action = useAction()
  const choices =
    tasks.data?.items.flatMap((r) =>
      r.task
        ? [
            {
              value: r.task.id,
              label: r.plan.exam + ' · ' + r.target.label + ' · 第 ' + r.sequence + ' 轮',
            },
          ]
        : [],
    ) ?? []
  return (
    <div className="stack">
      <Card title="联系医护">
        <div className="stack">
          <Select
            placeholder="选择关联随访"
            value={taskId ?? choices[0]?.value}
            options={choices}
            onChange={setTaskId}
          />
          {!choices.length && <Alert content="暂时没有可关联的随访任务，任务登记后可在此留言。" />}
          <Input.TextArea
            placeholder="请输入想向医生或护士反馈的问题"
            maxLength={1000}
            showWordLimit
            autoSize={{ minRows: 4, maxRows: 10 }}
            value={content}
            onChange={setContent}
          />
          <Button
            long
            type="primary"
            size="large"
            loading={action.busy}
            disabled={!content.trim() || !choices.length}
            onClick={() =>
              action.run(
                () => feedbackService.create({ taskId: taskId ?? choices[0].value, content }),
                '反馈已发送',
                () => setContent(''),
              )
            }
          >
            发送反馈
          </Button>
        </div>
      </Card>
      <Async query={list.result}>
        {(d) => (
          <>
            {d.items.map((f) => (
              <Card key={f.id} title={fmt(f.createdAt)} extra={<Status value={f.status} />}>
                <p className="pre">{f.content}</p>
                {f.replies.map((x, i) => (
                  <div key={i} className="note-box tint mt">
                    <b>{x.author}</b>
                    <p>{x.content}</p>
                  </div>
                ))}
              </Card>
            ))}
            {d.total > d.pageSize && <Pagination {...list.pagination} />}
          </>
        )}
      </Async>
    </div>
  )
}
