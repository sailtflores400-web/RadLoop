import { Link, useNavigate } from 'react-router-dom'
import { Button, Card, Tag } from '@arco-design/web-react'
import { IconPlus, IconScan } from '@arco-design/web-react/icon'
import { dashboardService } from '@/services'
import { useMe } from '@/stores/session'
import { useData, useList } from '@/hooks/data'
import { Async } from '@/pages/exception/Exception'
import { Metrics, RecentCases, Stats, WorkTodos } from '@/components/business/Overview'
import { Chart } from '@/components/charts/Charts'
import { PageTitle, More, DataTable, col, Status, Ellipsis } from '@/components/common/Views'
import { options } from '@/utils/labels'
import { fmt } from '@/utils/period'
export function DoctorHome() {
  const me = useMe(),
    navigate = useNavigate()
  const query = useData('dashboard', () => dashboardService.getDoctorOverview())
  return (
    <Async query={query}>
      {(d) => (
        <div className="stack">
          <PageTitle title="医生工作台" sub={me.name + '　/　' + me.departmentName}>
            {me.permissions.includes('caseSheet.create') && (
              <Button type="primary" icon={<IconPlus />} onClick={() => navigate('/doctor/cases/new')}>
                新建病例单
              </Button>
            )}
            {me.permissions.includes('audit.create') && (
              <Button
                type="outline"
                disabled={!d.aiEnabled}
                icon={<IconScan />}
                onClick={() => navigate('/doctor/audit?start=1')}
              >
                开始智能核查
              </Button>
            )}
          </PageTitle>
          <Metrics items={d.metrics} />
          <div className="section-grid wide-left">
            <WorkTodos data={d} />
            <Card title="AI 核查概览" extra={<More to="/doctor/audit">核查中心</More>}>
              <div className="between">
                <span className="muted">待核实异常分布</span>
                <Tag color={d.aiEnabled ? 'green' : 'gray'}>
                  {d.aiEnabled ? '核查已启用' : '核查已关闭'}
                </Tag>
              </div>
              <Chart data={d.anomalyStats} type="ring" height={220} />
            </Card>
          </div>
          <Stats data={d} />
          <RecentCases data={d} />
        </div>
      )}
    </Async>
  )
}
export function Statistics() {
  const query = useData('dashboard', () => dashboardService.getDoctorOverview())
  return (
    <Async query={query}>
      {(d) => (
        <div className="stack">
          <PageTitle title="数据统计" sub="当前授权范围" />
          <Metrics items={d.metrics} />
          <Stats data={d} />
          <div className="section-grid">
            <Card title="待核实异常分布">
              <Chart data={d.anomalyStats} type="ring" />
            </Card>
            <Card title="业务处理趋势" extra="近 6 个月 · 本人临床操作">
              <Chart data={d.trend} type="bar" />
            </Card>
          </div>
        </div>
      )}
    </Async>
  )
}
export function Todos() {
  const state = useList('todos', dashboardService.todos)
  return (
    <div className="stack">
      <PageTitle title="待办事项" sub="随业务进展自动更新" />
      <DataTable<import('@/contracts/operations').Todo>
        state={state}
        filters={{ placeholder: '搜索待办或患者', statuses: options('HIGH', 'NORMAL', 'LOW') }}
        columns={[
          col('优先级', (r) => <Status value={r.priority} />, 90),
          col('事项', (r) => <Link to={r.route}>{r.title}</Link>, 210),
          col('分类', (r) => r.kind, 120),
          col('说明', (r) => <Ellipsis text={r.detail} />),
          col('更新时间', (r) => fmt(r.at), 164),
          col('操作', (r) => <Link to={r.route}>去处理</Link>, 84),
        ]}
      />
    </div>
  )
}
