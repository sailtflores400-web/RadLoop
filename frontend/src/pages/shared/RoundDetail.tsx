import { mockEnabled } from '@/app/config'
import { PublicationActions, ExamAction, ExternalReceipt } from '@/components/business/Arrangements'
import { SuggestNext, ComparisonChoice } from '@/components/business/TargetVerification'
import { Alert, Card, Tag, Timeline, Typography } from '@arco-design/web-react'
import { Link, useParams } from 'react-router-dom'
import { useData } from '@/hooks/data'
import { useMe } from '@/stores/session'
import { followupPlanService } from '@/services'
import { Info, PageTitle, Status, Blank } from '@/components/common/Views'
import { DisputedEvidence } from '@/components/business/FeedbackReview'
import { LinkEvidence } from '@/components/business/LinkEvidence'
import {
  PlanChanges,
  ReviewCitations,
  RoundSources,
  SameTarget,
} from '@/components/business/FollowupEvidence'
import { Attachments } from '@/components/business/Attachments'
import {
  Amend,
  Assign,
  EvidenceReview,
  NextReview,
  Register,
  Supplement,
} from '@/components/business/DoctorActions'
import {
  ChangeCard,
  CancelBooking,
  MaterialActions,
  NurseToolbar,
} from '@/components/business/NurseActions'
import { Async } from '@/pages/exception/Exception'
import { fmt, periodText } from '@/utils/period'
import { eventTitle, label } from '@/utils/labels'

export function RoundPage() {
  const { id = '' } = useParams(),
    me = useMe(),
    doctor = me.role === 'DOCTOR'
  const withChoices =
    !mockEnabled &&
    doctor &&
    me.permissions.includes('followup.plan') &&
    me.permissions.includes('appointment.read')
  const query = useData(
    'round',
    () => followupPlanService.getById(id, withChoices ? { includeBookingChoices: '1' } : undefined),
    withChoices ? [id, 'bookingChoices'] : id,
  )
  const base = doctor ? '/doctor' : '/nurse'
  return (
    <Async query={query}>
      {(r) => {
        const t = r.task,
          owner = me.id === t?.ownerId
        return (
          <div className="stack">
            <PageTitle
              title={r.patient.name + ' · ' + r.plan.exam}
              sub={'第 ' + r.sequence + ' 轮'}
              back={base + (doctor ? '/followups' : '/tasks')}
            >
              {doctor && (
                <>
                  <Amend r={r} />
                  <Register round={r} />
                  <Assign r={r} />
                  {t?.status === 'IN_PROGRESS' && <Supplement r={r} reports={r.reports} />}
                </>
              )}
            </PageTitle>
            {!doctor && <NurseToolbar r={r} />}
            {!mockEnabled && doctor && <PublicationActions r={r} />}
            {!mockEnabled && !doctor && (
              <div className="actions">
                <ExamAction r={r} />
              </div>
            )}
            {!mockEnabled && doctor && me.permissions.includes('report.medicalReview') && (
              <div className="actions">
                <SuggestNext r={r} />
                {me.permissions.includes('audit.create') && <ComparisonChoice r={r} />}
              </div>
            )}
            {r.resultUnderReview && (
              <Alert
                type="warning"
                title="原结论已暂停公开"
                content={
                  r.disputes?.length
                    ? '请在下方“本轮依据待核实”中逐项处理争议，再到待办事项单独复核结论。'
                    : '原审核记录已存档。请在待办事项中复核依据及公开结论，勿重复结案。'
                }
              />
            )}
            {r.result && !r.resultUnderReview && (
              <Alert type="success" title="本轮随访已完成，结果已发布" content={r.result} />
            )}
            {r.requests
              .filter((q) => ['OPEN', 'SUBMITTED'].includes(q.status))
              .map((q) => (
                <Alert
                  type={q.status === 'OPEN' ? 'warning' : 'info'}
                  key={q.id}
                  title={q.status === 'OPEN' ? '等待补充材料' : '补充材料已提交'}
                  content={q.reason}
                />
              ))}
            <div className="section-grid wide-left">
              <div className="stack">
                <Card
                  title="随访计划"
                  extra={
                    <div className="actions">
                      {r.overdue && <Tag color="red">已逾期</Tag>}
                      <Status value={r.plan.status} />
                    </div>
                  }
                >
                  <Info
                    columns={2}
                    items={[
                      [
                        '患者',
                        me.permissions.includes('patient.read') ? (
                          <Link to={base + '/patients/' + r.patientId}>{r.patient.name}</Link>
                        ) : (
                          r.patient.name
                        ),
                      ],
                      ['档案编号', r.patient.number],
                      ['主管医生', r.patient.doctorName],
                      ['科室', r.patient.departmentName],
                      ['随访对象', r.target.label],
                      ['目标标识', r.target.identifier],
                    ]}
                  />
                  <div className="note-box tint mt">
                    <b>
                      {periodText(r.plan.period)}　·　{r.plan.exam}
                    </b>
                    <p>{r.plan.requirements}</p>
                  </div>
                  <div className="small soft mt">
                    轮次编号　
                    <Typography.Text copyable type="secondary">
                      {r.id}
                    </Typography.Text>
                  </div>
                  {doctor && <PlanChanges r={r} />}
                  {!doctor && r.plans.length > 1 && (
                    <div className="small soft mt">
                      历史计划　
                      {r.plans
                        .filter((p) => p.status !== 'ACTIVE')
                        .map((p) => periodText(p.period) + '（' + label(p.status) + '）')
                        .join('、')}
                    </div>
                  )}
                </Card>
                {doctor && <RoundSources r={r} />}
                {me.permissions.includes('report.read') && (
                  <Card
                    title="检查报告与材料"
                    extra={
                      <div className="actions">
                        <LinkEvidence round={r} />
                        {doctor && me.permissions.includes('audit.read') && (
                          <Link to={'/doctor/audit?patientId=' + r.patientId}>智能核查</Link>
                        )}
                      </div>
                    }
                  >
                    {r.reports.length ? (
                      r.reports.map((d) => (
                        <article key={d.id} className="note-box">
                          <div className="between wrap">
                            <Link to={base + '/reports/' + d.id}>
                              <b>
                                {d.code} · {label(d.kind)} · V{d.current.version}
                                {d.shared ? ' · 共用报告' : ''}
                              </b>
                            </Link>
                            <Status value={d.status} />
                          </div>
                          <p className="small soft">
                            {d.examDate}　·　{d.hospital}
                          </p>
                          <p className="pre">{d.current.content}</p>
                          <Attachments files={d.files} />
                          {d.checkNote && <p className="small muted">核对备注　{d.checkNote}</p>}
                          {!doctor && <MaterialActions d={d} active={t?.status === 'IN_PROGRESS'} />}
                        </article>
                      ))
                    ) : (
                      <Blank
                        text={
                          doctor && r.plan.sourceVersionId
                            ? '本轮暂无关联材料。计划已有报告依据，制定计划时引用的报告不会自动列为本轮复查材料。'
                            : '本轮暂无关联材料'
                        }
                      />
                    )}
                  </Card>
                )}
                {doctor && <DisputedEvidence r={r} />}
                {me.permissions.includes('report.medicalReview') && <EvidenceReview r={r} />}
                {doctor && r.recommendations.length > 0 && (
                  <Card id="next-review" tabIndex={-1} title="下一轮建议 · 独立审核">
                    {r.recommendations.map((rec) => (
                      <NextReview key={rec.id} rec={rec} round={r} />
                    ))}
                  </Card>
                )}
                {doctor && r.reviews.length > 0 && (
                  <Card title="医生审核记录">
                    {r.reviews.map((rev) => (
                      <div key={rev.id} className="note-box">
                        <div className="between">
                          <b>{eventTitle(rev.decision)}</b>
                          <span className="small soft">{fmt(rev.createdAt)}</span>
                        </div>
                        <p>{rev.comment}</p>
                        {rev.id === r.verification?.reviewId && <ReviewCitations r={r} />}
                      </div>
                    ))}
                  </Card>
                )}
              </div>
              <div className="stack">
                {doctor && <SameTarget r={r} />}
                <Card title="任务责任" extra={t ? <Status value={t.status} /> : <Tag>未登记</Tag>}>
                  <Info
                    items={[
                      [
                        r.status === 'OPEN' ? '当前责任' : '最后经办',
                        t?.ownerName ??
                          (!t ? '未登记执行任务' : r.status === 'OPEN' ? '科室值守队列' : '无'),
                      ],
                      ...(t?.assignedName && t.assignedName !== t.ownerName
                        ? [['已分派给', t.assignedName] as [string, string]]
                        : []),
                      ...(t
                        ? [
                            [
                              '护士签收',
                              t.acceptedAt
                                ? '已签收 · ' + fmt(t.acceptedAt)
                                : t.assignedName
                                  ? '待签收'
                                  : '待分派护士',
                            ] as [string, string],
                          ]
                        : []),
                      ...(t && me.permissions.includes('handover.read')
                        ? [
                            [
                              '交接状态',
                              t.pendingHandover
                                ? '待 ' + t.pendingHandover.toName + ' 接收'
                                : '无待处理交接',
                            ] as [string, string],
                          ]
                        : []),
                      ...(r.published
                        ? [
                            [
                              '本版安排',
                              r.published.receivedAt
                                ? '患者已确认收到 · ' + fmt(r.published.receivedAt)
                                : '待患者确认收到',
                            ] as [string, string],
                          ]
                        : []),
                      ...(r.examinedAt ? [['已登记检查', r.examinedAt] as [string, string]] : []),
                      ...(me.permissions.includes('caseSheet.read') && r.receipt
                        ? [
                            [
                              '病例单回执',
                              r.receipt.status === 'ACKNOWLEDGED' ? '患者已接收病例单' : '待患者接收病例单',
                            ] as [string, string],
                          ]
                        : []),
                    ]}
                  />
                </Card>
                {me.permissions.includes('appointment.read') && (
                  <Card title="预约记录" extra={doctor && <ExternalReceipt r={r} />}>
                    {r.appointments.length ? (
                      r.appointments.map((a) => (
                        <div key={a.id} className="note-box">
                          <div className="between">
                            <b>
                              {a.date}　{a.slot}
                            </b>
                            <Status value={a.status} />
                          </div>
                          <p>{a.hospital}</p>
                          {a.reason && <small>{a.reason}</small>}
                          {owner && a.status === 'BOOKED' && t?.status === 'IN_PROGRESS' && (
                            <CancelBooking a={a} compact />
                          )}
                        </div>
                      ))
                    ) : (
                      <p className="muted">尚未预约</p>
                    )}
                  </Card>
                )}
                {r.changes.map((c) => (
                  <ChangeCard key={c.id} c={c} ownerId={t?.ownerId} />
                ))}
                <Card title="回访记录">
                  {r.contacts.length ? (
                    r.contacts.map((c) => (
                      <div key={c.id} className="note-box">
                        <b>
                          {label(c.kind)} · {c.author}
                        </b>
                        <p className="pre">{c.content}</p>
                        <small className="soft">{fmt(c.createdAt)}</small>
                      </div>
                    ))
                  ) : (
                    <p className="muted">暂无回访</p>
                  )}
                </Card>
                <Card title="业务时间线">
                  <Timeline>
                    {r.timeline.map((e, i) => (
                      <Timeline.Item key={i} dotColor={i ? '#c9d3d4' : '#0f766e'} label={fmt(e.at)}>
                        <b>{eventTitle(e.title)}</b> · {e.actor}
                        <div className="muted pre">{e.description}</div>
                      </Timeline.Item>
                    ))}
                  </Timeline>
                </Card>
              </div>
            </div>
          </div>
        )
      }}
    </Async>
  )
}
