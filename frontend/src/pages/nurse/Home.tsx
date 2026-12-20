import { Link } from 'react-router-dom'
import { Card, Tag } from '@arco-design/web-react'
import { IconCalendar, IconClockCircle } from '@arco-design/web-react/icon'
import { dashboardService } from '@/services'
import { useMe } from '@/stores/session'
import { useData } from '@/hooks/data'
import { Async } from '@/pages/exception/Exception'
import { Metrics, TodoRows, WorkTodos } from '@/components/business/Overview'
import { Chart } from '@/components/charts/Charts'
import { PageTitle, More, Status, Blank } from '@/components/common/Views'
import { fmt } from '@/utils/period'
export default function NurseHome() {
  const me = useMe(),
    query = useData('dashboard', () => dashboardService.getOverview())
  return (
    <Async query={query}>
      {(d) => (
        <div className="stack">
          <PageTitle title="护士工作台" sub={me.name + '　/　' + me.departmentName}>
            {me.permissions.includes('appointment.read') && (
              <Link
                to="/nurse/appointments"
                className="arco-btn arco-btn-primary arco-btn-size-default arco-btn-shape-square"
              >
                <IconCalendar /> 预约管理
              </Link>
            )}
          </PageTitle>
          <Metrics items={d.metrics} />
          <div className="section-grid wide-left">
            <WorkTodos data={d} />
            <Card title="近期预约" extra={<More to="/nurse/appointments" />}>
              {d.appointments.slice(0, 5).map((a) => (
                <Link key={a.id} to={'/nurse/tasks/' + a.roundId} className="appointment-row">
                  <span>
                    <IconClockCircle /> {fmt(a.date, 'MM/DD')}　{a.slot}
                  </span>
                  <b>{a.patient.name}</b>
                  <small>{a.exam}</small>
                </Link>
              ))}
              {!d.appointments.length && <Blank />}
            </Card>
          </div>
          <div className="section-grid">
            <Card title="随访执行进度" extra={<Tag color="green">当前任务</Tag>}>
              <Chart data={d.taskStats} type="ring" />
            </Card>
            <Card title="重点跟进摘要" extra={<More to="/nurse/assistant">智能助手</More>}>
              <TodoRows
                todos={d.todos.filter((t) => t.priority === 'HIGH')}
                limit={4}
                emptyText="当前没有高优先级事项"
              />
            </Card>
          </div>
          {me.permissions.includes('feedback.manage') && (
            <Card title="最新患者反馈" extra={<More to="/nurse/feedback" />}>
              {d.feedback.length ? (
                d.feedback.map((f) => (
                  <Link to="/nurse/feedback" className="todo-row" key={f.id}>
                    <b>{f.patientName}</b>
                    <span className="grow clip">{f.content}</span>
                    <Status value={f.status} />
                  </Link>
                ))
              ) : (
                <Blank />
              )}
            </Card>
          )}
        </div>
      )}
    </Async>
  )
}
