import { Link, useNavigate } from 'react-router-dom'
import { Button, Card, Tag } from '@arco-design/web-react'
import { IconPlus, IconScan } from '@arco-design/web-react/icon'
import { dashboardService } from '@/services'
import { useMe } from '@/stores/session'
import { useData, useList } from '@/hooks/data'
import { Async } from '@/pages/exception/Exception'
import { Metrics, RecentCases, Stats, WorkTodos } from '@/components/business/Overview'
import { ReportFilters } from '@/components/business/JobQueue'
import { reportPlanPath } from '@/router/navigation'
import { Chart } from '@/components/charts/Charts'
import { PageTitle, More, DataTable, col, Status, Ellipsis } from '@/components/common/Views'
import { options } from '@/utils/labels'
import { fmt } from '@/utils/period'
import { mockEnabled } from '@/app/config'
import type { HttpOutput, ReportCheck } from '@/contracts/phase2'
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
const progressText: Record<ReportCheck['state'], string> = {
  QUEUED: '已提交，等待自动分析',
  ANALYZING: '已提交，AI 正在提取候选',
  CHECKING: '正在核对业务资料',
  CHECKED: '已完成核对',
  EMPTY: 'AI 未提取到明确候选，请核对原文中的随访要求',
  FAILED: '自动分析失败，请核对原文并人工办理',
  CHECK_FAILED: '业务核对失败，请人工核实台账和任务',
  STALE: '旧版依据已失效，请核对最新原文',
  DISABLED: '自动分析已关闭，请人工核对原文',
  MANUAL: '暂无可用的分析结果，请人工核对',
}
const processing = (c: ReportCheck) => ['QUEUED', 'ANALYZING', 'CHECKING'].includes(c.state)
function ReportProgress({ checks }: { checks: ReportCheck[] }) {
  const me = useMe()
  return (
    <Card
      title="报告处理进度"
      extra={<span className="small muted">最近提交的原件与会诊 · 最多 5 份</span>}
    >
      <div className="mb">
        <ReportFilters />
      </div>
      <div role="status">
        {checks.map((c) => (
          <div className="between wrap note-box" key={c.versionId}>
            <div className="report-identity">
              <b>
                {c.patientName} · {c.code}
              </b>
              {' · V'}
              {c.version}
              {c.version > 1 && <span className="muted"> · 已更正，旧版结果不适用</span>}
            </div>
            <div className="grow">
              <span className={processing(c) ? 'teal' : c.state === 'CHECKED' ? '' : 'warning-text'}>
                {progressText[c.state]}
              </span>
              {c.pendingCount ? (
                <span> · {c.pendingCount} 项待核实</span>
              ) : (
                c.state === 'CHECKED' && <span> · 暂无关联核查事项，仍需医生判断</span>
              )}
            </div>
            <div className="actions">
              {c.findingId && <Link to={'/doctor/audit/' + c.findingId}>核实依据</Link>}
              <Link to={'/doctor/reports/' + c.reportId}>查看原文</Link>
              {c.jobId && <Link to={'/doctor/audit?job=' + c.jobId}>处理记录</Link>}
              {!processing(c) &&
                !c.pendingCount &&
                c.state !== 'STALE' &&
                me.permissions.includes('followup.plan') && (
                  <Link to={reportPlanPath(c.reportId, c.versionId)}>人工制定计划</Link>
                )}
            </div>
          </div>
        ))}
      </div>
    </Card>
  )
}
export function Todos() {
  const state = useList('todos', (q) =>
    dashboardService.todos(mockEnabled ? q : { ...q, includeReportChecks: '1' }),
  )
  const data: HttpOutput<'todos'> | undefined = state.result.data
  const checks = data?.reportChecks ?? []
  return (
    <div className="stack">
      <PageTitle title="待办事项" sub="随业务进展自动更新" />
      {!!checks.length && <ReportProgress checks={checks} />}
      <DataTable<import('@/contracts/operations').Todo>
        state={state}
        emptyText={
          state.params.keyword || state.params.status
            ? '没有符合筛选条件的待办'
            : checks.some(processing)
              ? '报告仍在处理，核查事项生成后将在这里显示'
              : '当前暂无待办，请结合原文判断随访需求'
        }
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
