import { useNavigate, Link } from 'react-router-dom'
import { Card, Tag, Button, Table } from '@arco-design/web-react'
import {
  IconUserGroup,
  IconFile,
  IconSchedule,
  IconCheckCircle,
  IconScan,
  IconExclamationCircle,
  IconRight,
  IconCalendar,
  IconNotification,
  IconClockCircle,
  IconRobot,
  IconStorage,
  IconBranch,
} from '@arco-design/web-react/icon'
import type { Dashboard, Metric, Todo } from '@/contracts/operations'
import type { CaseView } from '@/contracts/clinical'
import { routeGranted } from '@/router/navigation'
import { useMe } from '@/stores/session'
import { Blank, Status, More, col } from '@/components/common/Views'
import { Chart } from '@/components/charts/Charts'
import { fmt } from '@/utils/period'
const icons = {
  DOCTOR: [IconUserGroup, IconFile, IconSchedule, IconCheckCircle, IconScan, IconExclamationCircle],
  NURSE: [IconUserGroup, IconSchedule, IconNotification, IconCalendar, IconFile, IconClockCircle],
  ADMIN: [IconUserGroup, IconUserGroup, IconUserGroup, IconBranch, IconCalendar, IconExclamationCircle],
  PATIENT: [IconUserGroup, IconFile, IconCalendar, IconNotification],
  AI: [IconRobot, IconClockCircle, IconStorage, IconCheckCircle],
}
export function Metrics({ items, ai = false }: { items: Metric[]; ai?: boolean }) {
  const me = useMe(),
    navigate = useNavigate()
  return (
    <div className={'metrics n' + items.length}>
      {items.map(({ label, value, route, unit }, i) => {
        const Icon = icons[ai ? 'AI' : me.role][i] ?? IconSchedule
        const content = (
          <>
            <div className="stat-heading">
              <span>{label}</span>
              <i className={'metric-icon tone-' + i}>
                <Icon />
              </i>
            </div>
            <strong>
              {value}
              <small>{unit}</small>
            </strong>
          </>
        )
        return route && routeGranted(me, route) ? (
          <button key={label} className="metric" onClick={() => navigate(route)}>
            {content}
          </button>
        ) : (
          <div key={label} className="metric">
            {content}
          </div>
        )
      })}
    </div>
  )
}
export function TodoRows({
  todos,
  limit = 5,
  emptyText = '当前没有待办事项',
}: {
  todos: Todo[]
  limit?: number
  emptyText?: string
}) {
  return (
    <div className="todo-list">
      {todos.length ? (
        todos.slice(0, limit).map((t) => (
          <Link key={t.id} to={t.route} className="todo-row">
            <Tag
              color={
                t.priority === 'HIGH'
                  ? 'orangered'
                  : t.priority === 'LOW'
                    ? 'gray'
                    : t.kind.includes('核查')
                      ? 'purple'
                      : 'arcoblue'
              }
            >
              {t.kind}
            </Tag>
            <div className="grow clip">
              <b>{t.title === t.kind && t.detail ? t.detail : t.title}</b>
              {t.title !== t.kind && <span className="clip">{t.detail}</span>}
            </div>
            <span className="small soft">{fmt(t.at, 'MM-DD')}</span>
            <IconRight />
          </Link>
        ))
      ) : (
        <Blank text={emptyText} />
      )}
    </div>
  )
}
export function WorkTodos({ data }: { data: Dashboard }) {
  const doctor = useMe().role === 'DOCTOR'
  return (
    <Card
      title={
        <span>
          当前待处理事项 <span className="count">{data.todos.length}</span>
        </span>
      }
      extra={<More to={doctor ? '/doctor/todos' : '/nurse/assistant'} />}
    >
      <TodoRows todos={data.todos} />
    </Card>
  )
}
export function Stats({ data }: { data: Dashboard }) {
  return (
    <div className="section-grid">
      <Card title="病例单发布情况" extra={<span className="small soft">近 6 个月创建 · 当前已发布</span>}>
        <Chart data={data.caseStats} />
      </Card>
      <Card title="随访任务状态">
        <Chart data={data.taskStats} type="bar" color="#369e93" />
      </Card>
    </div>
  )
}
export function RecentCases({ data }: { data: Dashboard }) {
  const navigate = useNavigate(),
    me = useMe()
  if (!me.permissions.includes('caseSheet.read')) return null
  return (
    <Card title="最近病例单" extra={<More to="/doctor/cases" />}>
      <Table<CaseView>
        rowKey="id"
        scroll={{ x: 790 }}
        data={data.cases.slice(0, 5)}
        pagination={false}
        columns={[
          col('病例单编号', (r) => <Link to={'/doctor/cases/' + r.id}>{r.number}</Link>, 175),
          col('患者', (r) => r.patient.name),
          col('检查项目', (r) => r.current.exam),
          col('更新日期', (r) => fmt(r.updatedAt, 'YYYY-MM-DD'), 130),
          col('发布状态', (r) => <Status value={r.status} />),
          col('患者接收', (r) => (
            <Status value={r.receipt?.status}>{r.receipt?.status === 'PENDING' ? '待接收' : null}</Status>
          )),
          col(
            '操作',
            (r) => (
              <Button type="text" onClick={() => navigate('/doctor/cases/' + r.id)}>
                查看
              </Button>
            ),
            80,
          ),
        ]}
      />
    </Card>
  )
}
