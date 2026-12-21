import { Link, useParams } from 'react-router-dom'
import { Alert, Button, Card, Tag, Timeline, Pagination } from '@arco-design/web-react'
import {
  IconArrowRight,
  IconCalendar,
  IconFile,
  IconMessage,
  IconRight,
  IconSchedule,
  IconUpload,
} from '@arco-design/web-react/icon'
import { useMe } from '@/stores/session'
import { routeGranted } from '@/router/navigation'
import { useData, useList } from '@/hooks/data'
import { caseSheetService, dashboardService, followupPlanService } from '@/services'
import { Async } from '@/pages/exception/Exception'
import { Blank, More, Status } from '@/components/common/Views'
import { Command } from '@/components/forms/Command'
import { CaseBody } from '@/pages/doctor/Cases'
import { fmt } from '@/utils/period'
import { eventTitle } from '@/utils/labels'
import { currentRound, dateText, progressLabel, roundPath, targetText } from './arrangement'

function Latest({ id }: { id: string }) {
  const query = useData('round', () => followupPlanService.getById(id), id)
  return (
    <Async query={query}>
      {(r) =>
        r.timeline.length ? (
          <Timeline className="patient-timeline">
            {r.timeline.slice(0, 4).map((e, i) => (
              <Timeline.Item key={i} dotColor={i ? '#ccd8da' : '#0f766e'}>
                <div className="between">
                  <b>{eventTitle(e.title)}</b>
                  <small className="soft">{fmt(e.at, 'MM-DD HH:mm')}</small>
                </div>
                <p className="muted">{e.description}</p>
              </Timeline.Item>
            ))}
          </Timeline>
        ) : (
          <Blank />
        )
      }
    </Async>
  )
}
export default function PatientHome() {
  const me = useMe(),
    query = useData('dashboard', () => dashboardService.getOverview())
  return (
    <Async query={query}>
      {(d) => {
        const reviewing = d.rounds.filter((r) => r.resultUnderReview)
        const current = currentRound(d.rounds)
        const status = current && progressLabel(current)
        const openCount = d.rounds.filter((r) => r.status === 'OPEN').length
        return (
          <div className="stack patient-home">
            <div className="between">
              <h1>{me.name}，您好</h1>
              <span className="muted small">{fmt(new Date().toISOString(), 'M 月 D 日 dddd')}</span>
            </div>
            {me.permissions.includes('followup.read') && (
              <section className="next-card">
                <div className="row">
                  <IconCalendar />
                  {status === '随访中' ? (current.overdue ? '复查计划已逾期' : '下一次复查') : '随访进展'}
                  {openCount > 1 && ' · ' + openCount + ' 项进行中'}
                </div>
                <h2>
                  {!current
                    ? '暂无复查安排'
                    : status === '随访中'
                      ? dateText(current)
                      : status === '已完成'
                        ? '本轮随访已完成'
                        : status}
                </h2>
                <p>
                  {current
                    ? targetText(current, d.rounds) +
                      ' · 第 ' +
                      current.sequence +
                      ' 轮 · ' +
                      current.plan.exam
                    : '新的复查安排会显示在这里。'}
                </p>
                {current && (
                  <p>
                    {current.patient.doctorName}
                    {status !== '随访中' &&
                      ' · ' +
                        (current.examinedAt ? '检查 ' + current.examinedAt : '安排 ' + dateText(current))}
                  </p>
                )}
                {current?.published && current.status === 'OPEN' && (
                  <p>本版安排 · {current.published.receivedAt ? '已确认收到' : '请查看详情并确认收到'}</p>
                )}
                {current && (
                  <Link to={roundPath(current.id)}>
                    {current.status === 'OPEN' || current.resultUnderReview
                      ? '查看复查详情'
                      : '查看随访结果'}{' '}
                    <IconArrowRight />
                  </Link>
                )}
                <svg width="144" height="144" viewBox="0 0 144 144" aria-hidden="true">
                  <circle
                    cx="84"
                    cy="76"
                    r="58"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="12"
                    strokeDasharray="290 75"
                    transform="rotate(-55 84 76)"
                  />
                  <path
                    d="M84 47v58M55 76h58"
                    stroke="currentColor"
                    strokeWidth="15"
                    strokeLinecap="round"
                  />
                  <circle cx="115" cy="26" r="9" fill="currentColor" />
                </svg>
              </section>
            )}
            {reviewing
              .filter((r) => r.id !== current?.id)
              .map((r) => (
                <Link key={r.id} to={roundPath(r.id)}>
                  <Alert
                    type="warning"
                    content={
                      r.target.label +
                      ' · ' +
                      r.plan.exam +
                      ' · 第 ' +
                      r.sequence +
                      ' 轮结果待重新审核，查看详情'
                    }
                  />
                </Link>
              ))}
            <div className="patient-actions">
              {[
                { to: 'cases', label: '我的病例单', icon: <IconFile /> },
                { to: 'followups', label: '我的随访', icon: <IconSchedule /> },
                { to: 'upload', label: '上传报告', icon: <IconUpload /> },
                { to: 'feedback', label: '联系医护', icon: <IconMessage /> },
              ]
                .filter((a) => routeGranted(me, '/patient/' + a.to))
                .map((a, i) => (
                  <Link key={a.to} to={'/patient/' + a.to}>
                    <i className={'metric-icon tone-' + i}>{a.icon}</i>
                    {a.label}
                  </Link>
                ))}
            </div>
            <Card title="待处理事项" extra={<Tag color="orangered">{d.todos.length} 项</Tag>}>
              {d.todos.length ? (
                d.todos.map((t) => (
                  <Link key={t.id} className="todo-row" to={t.route}>
                    <div className="patient-todo">
                      <b>{t.title}</b>
                      {t.detail && <div className="small">{t.detail}</div>}
                    </div>
                    <IconRight />
                  </Link>
                ))
              ) : (
                <p className="muted small">当前没有待处理事项</p>
              )}
            </Card>
            {me.permissions.includes('followup.read') && (
              <Card title="最新随访动态" extra={<More to="/patient/followups" />}>
                {current ? <Latest id={current.id} /> : <Blank />}
              </Card>
            )}
          </div>
        )
      }}
    </Async>
  )
}
export function PatientCases() {
  const list = useList('patient-cases', caseSheetService.list)
  return (
    <Async query={list.result}>
      {(d) => (
        <div className="stack">
          {d.items.length ? (
            d.items.map((r) => (
              <Link key={r.id} to={'/patient/cases/' + r.id}>
                <Card
                  title={r.current.exam + '病例单'}
                  extra={
                    <Status value={r.receipt?.status}>
                      {r.receipt?.status === 'PENDING' ? '待接收' : null}
                    </Status>
                  }
                >
                  <div className="between muted">
                    <span>
                      {r.publication?.publisherName} · {r.current.department}
                    </span>
                    <span>{fmt(r.publication?.createdAt, 'YYYY-MM-DD')}</span>
                  </div>
                  <div className="between mt">
                    <span className="small soft">{r.number}</span>
                    <span className="teal">
                      查看详情 <IconRight />
                    </span>
                  </div>
                </Card>
              </Link>
            ))
          ) : (
            <Card>
              <Blank text="暂无已发布病例单" />
            </Card>
          )}
          {d.total > d.pageSize && <Pagination {...list.pagination} />}
        </div>
      )}
    </Async>
  )
}
export function PatientCase() {
  const { id = '' } = useParams(),
    query = useData('case', () => caseSheetService.getById(id), id)
  return (
    <Async query={query}>
      {(r) => (
        <div className="stack">
          <CaseBody row={r} />
          {r.receipt?.status === 'PENDING' && r.publication ? (
            <Command
              label="确认接收"
              type="primary"
              long
              size="large"
              submit={() =>
                caseSheetService.acknowledge(r.id, {
                  expectedVersion: r.version,
                  publicationId: r.publication!.id,
                })
              }
              success="已确认接收"
            >
              已阅读这份病例单，确认接收当前版本？
            </Command>
          ) : (
            <Button long size="large" disabled>
              已接收 · {fmt(r.receipt?.receivedAt)}
            </Button>
          )}
          {r.roundId && (
            <Link className="center" to={roundPath(r.roundId)}>
              查看关联随访
            </Link>
          )}
        </div>
      )}
    </Async>
  )
}
