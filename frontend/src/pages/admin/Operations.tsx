import { Alert, Card, Progress, Table, Tag } from '@arco-design/web-react'
import {
  IconCheckCircleFill,
  IconMinusCircleFill,
  IconStorage,
  IconDesktop,
} from '@arco-design/web-react/icon'
import { dashboardService, systemService } from '@/services'
import { useData } from '@/hooks/data'
import { useMe } from '@/stores/session'
import { Async } from '@/pages/exception/Exception'
import { Metrics } from '@/components/business/Overview'
import { JobQueue } from '@/components/business/JobQueue'
import { PageTitle, Info, More, Status, Blank, col } from '@/components/common/Views'
import { Chart } from '@/components/charts/Charts'
import type { Dashboard, Monitor, Series, AuditLog } from '@/contracts/operations'
import { fmt } from '@/utils/period'
import { mockEnabled } from '@/app/config'
import { label } from '@/utils/labels'

const simulation = mockEnabled ? '模拟环境 · 资源与性能为演示数据' : '运行概况'
function Services({ m }: { m: Monitor }) {
  return (
    <Card title="系统服务状态" extra={mockEnabled ? <Tag color="arcoblue">模拟状态</Tag> : null}>
      {m.services.map((s) => (
        <div className="service-row" key={s.name}>
          <div className="row">
            {s.status === 'ONLINE' ? (
              <IconCheckCircleFill className="teal" />
            ) : (
              <IconMinusCircleFill className="soft" />
            )}
            <b>{s.name}</b>
          </div>
          <span className="muted">{s.description}</span>
          <Status value={s.status} />
        </div>
      ))}
    </Card>
  )
}
function Resources({ items }: { items: Series[] }) {
  return (
    <div className="stack resource-list">
      {items.map((r) => (
        <div key={r.label}>
          <div className="between">
            <span>{r.label}</span>
            <b>{r.value}%</b>
          </div>
          <Progress
            percent={r.value}
            showText={false}
            color={r.value > 85 ? '#d75b4c' : '#1b9b8a'}
            strokeWidth={8}
          />
        </div>
      ))}
    </div>
  )
}
function Runtime({ m }: { m: Monitor }) {
  return (
    <Card title="运行概况" extra={mockEnabled ? '本地模拟' : null}>
      <Resources items={m.resources} />
      <div className="between note-box mt">
        <div>
          <IconStorage />
          　排队中 {m.queue.find((s) => s.label === 'QUEUED')?.value}
        </div>
        <div>
          <IconDesktop />
          　运行中 {m.queue.find((s) => s.label === 'RUNNING')?.value}
        </div>
      </div>
    </Card>
  )
}
function DepartmentsTable({ d }: { d: Dashboard }) {
  return (
    <Card title="科室业务统计">
      <Table<Dashboard['departments'][number]>
        scroll={{ x: 860 }}
        rowKey="id"
        data={d.departments}
        pagination={false}
        columns={[
          col('科室', (r) => r.name, 150),
          col('在职人员', (r) => r.staff),
          col('患者档案', (r) => r.patients),
          col('随访任务', (r) => r.tasks),
          col('未分派', (r) => r.unassigned),
          col('未签收', (r) => r.pending),
          col('已逾期', (r) => <span className={r.overdue ? 'danger' : ''}>{r.overdue}</span>),
          col('待审核', (r) => r.review),
          col('已完成', (r) => r.completed),
        ]}
      />
    </Card>
  )
}
function RecentLogs({ d }: { d: Dashboard }) {
  return (
    <Card title="近期操作日志" extra={<More to="/admin/logs" />}>
      <Table<AuditLog>
        data={d.logs}
        pagination={false}
        rowKey="id"
        scroll={{ x: 540 }}
        columns={[
          col('账号', (r) => r.actor, 118),
          col('类型', (r) => <Status value={r.category} />, 115),
          col('操作', (r) => r.action),
          col('时间', (r) => fmt(r.createdAt, 'MM-DD HH:mm'), 112),
        ]}
      />
    </Card>
  )
}
export function AdminHome() {
  const me = useMe(),
    query = useData('dashboard', () => dashboardService.getOverview())
  const monitor = useData(
    'monitor',
    () => systemService.getMonitor(),
    null,
    me.permissions.includes('admin.system.read') || me.permissions.includes('admin.jobs'),
  )
  return (
    <Async query={query}>
      {(d) => (
        <div className="stack">
          <PageTitle title="管理工作台" sub={me.name}>
            <Tag color="arcoblue">{simulation}</Tag>
          </PageTitle>
          <Metrics items={d.metrics} />
          {monitor.data && (
            <div className="section-grid wide-left">
              <Services m={monitor.data} />
              <Runtime m={monitor.data} />
            </div>
          )}
          {me.permissions.includes('admin.supervise') && <DepartmentsTable d={d} />}
          <div className="section-grid">
            {monitor.data && (
              <Card title="AI 推理趋势" extra={mockEnabled ? '文档 / min' : '近 15 分钟 · 校验保存 / 分钟'}>
                {monitor.data.throughput.length ? (
                  <Chart data={monitor.data.throughput} height={310} />
                ) : (
                  <Blank text="当前配置暂无近期推理记录" />
                )}
              </Card>
            )}
            {me.permissions.includes('admin.audit') && <RecentLogs d={d} />}
          </div>
        </div>
      )}
    </Async>
  )
}
function Queue({ m }: { m: Monitor }) {
  return (
    <div className="metrics n6">
      {m.queue.map((item) => (
        <div className="metric" key={item.label}>
          <span className="muted">{label(item.label)}</span>
          <strong>{item.value}</strong>
        </div>
      ))}
    </div>
  )
}
export function MonitorPage() {
  const monitor = useData('monitor', () => systemService.getMonitor(), null, true, 10000)
  return (
    <Async query={monitor}>
      {(m) => (
        <div className="stack">
          <PageTitle title="系统监控" sub={simulation} />
          <div className="section-grid wide-left">
            <Services m={m} />
            <Runtime m={m} />
          </div>
          <Queue m={m} />
          <Card title="技术异常">
            {m.incidents.length ? (
              m.incidents.map((v, i) => <Alert key={i} type="warning" content={v} />)
            ) : (
              <Blank text="暂无异常" />
            )}
          </Card>
        </div>
      )}
    </Async>
  )
}
function InferenceActivity({ m }: { m: Monitor }) {
  const a = m.activity
  if (!a) return null
  return (
    <Card title="调用与办理记录" extra="当前配置 · 累计">
      <Info
        items={[
          ['核查作业', a.jobs + ' 项'],
          ['提取尝试', a.attempts + ' 次，含 ' + a.retries + ' 次重试'],
          ['提取结果', '已校验保存 ' + a.succeeded + ' 次，失败或中止 ' + a.failed + ' 次'],
          ['HTTP 请求', '已发出 ' + a.sent + ' 次，收到响应 ' + a.responses + ' 次'],
          ['模型返回', a.modelReplies + ' 次'],
          ['业务核对', a.reconciliations + ' 次，失败或中止 ' + a.reconcileFailed + ' 次'],
          ['核查事项', a.issues + ' 项，含历史事项'],
          ['医生办理', a.decisions + ' 条关联决定'],
        ]}
      />
      <p className="small muted mt">
        提取请求按适配器实际发送记录统计。模型返回须有匹配的模型名、响应标识和生成用量，校验保存次数含空结果，不能据此判断是否漏提。
        {a.unknown > 0 && '另有 ' + a.unknown + ' 次提取尚无传输记录。'}
      </p>
    </Card>
  )
}
export function Inference() {
  const monitor = useData('monitor', () => systemService.getMonitor(), null, true, 5000)
  return (
    <Async query={monitor}>
      {(m) => (
        <div className="stack">
          <PageTitle title="AI 推理中心" sub={simulation}>
            <Tag
              color={
                m.services.find((s) => s.name === (mockEnabled ? 'SGLang' : '推理服务'))?.status ===
                'ONLINE'
                  ? 'green'
                  : 'gray'
              }
            >
              {mockEnabled ? 'SGLang' : '推理服务'} ·{' '}
              {label(
                m.services.find((s) => s.name === (mockEnabled ? 'SGLang' : '推理服务'))?.status ?? '',
              )}
            </Tag>
          </PageTitle>
          <Metrics items={m.metrics} ai />
          <div className="section-grid">
            <Card title="模型信息" extra={mockEnabled ? <Tag>模拟</Tag> : null}>
              <Info
                items={[
                  ['模型名称', m.model],
                  [
                    '推理引擎',
                    mockEnabled ? 'SGLang' : m.services.find((s) => s.name === '推理服务')?.description,
                  ],
                  ['计算资源', m.device],
                  ['任务模式', '后台队列 · 异步核查'],
                  [
                    '提供方',
                    m.configuration?.protocol === 'sglang'
                      ? 'SGLang · 本机 HTTP'
                      : m.configuration?.provider === 'fixture'
                        ? '测试提供方'
                        : m.configuration?.provider === 'off'
                          ? '关闭'
                          : m.configuration?.protocol === 'contract'
                            ? 'HTTP 契约提供方'
                            : (m.configuration?.provider ?? '—'),
                  ],
                  ['提示词标识', m.configuration?.prompt ?? '未提供'],
                  [
                    '并发与重试',
                    m.configuration
                      ? m.configuration.concurrency +
                        ' 并发 · ' +
                        m.configuration.timeout +
                        ' 秒超时 · ' +
                        m.configuration.retries +
                        ' 次重试'
                      : '—',
                  ],
                  [
                    '输入与输出限额',
                    m.configuration
                      ? m.configuration.maxInput + ' / ' + m.configuration.maxOutput + ' 字节'
                      : '—',
                  ],
                  ['访问范围', '仅显示技术指标与脱敏任务状态'],
                ]}
              />
            </Card>
            {m.activity ? (
              <InferenceActivity m={m} />
            ) : (
              <Card title="GPU 资源">
                {m.gpu.length ? <Resources items={m.gpu} /> : <Blank text="未采集 GPU 指标" />}
              </Card>
            )}
          </div>
          <div className="section-grid">
            <Card title="吞吐趋势" extra={mockEnabled ? '文档 / min' : '近 15 分钟 · 校验保存 / 分钟'}>
              {m.throughput.length ? (
                <Chart data={m.throughput} />
              ) : (
                <Blank text="当前配置暂无近期推理记录" />
              )}
            </Card>
            <Card title={mockEnabled ? 'P95 延迟趋势' : '最近执行耗时'} extra="ms">
              {m.latency.length ? (
                <Chart data={m.latency} color="#4f7cde" unit=" ms" />
              ) : (
                <Blank text="当前配置暂无近期推理记录" />
              )}
            </Card>
          </div>
          <Queue m={m} />
          <JobQueue
            enabled={
              m.configuration?.enabled ??
              m.services.some(
                (s) => s.name === (mockEnabled ? 'SGLang' : '推理服务') && s.status === 'ONLINE',
              )
            }
          />
          {mockEnabled && (
            <Card title="模拟性能对比" extra="文档 / min">
              <Chart data={m.compare} type="bar" />
            </Card>
          )}
        </div>
      )}
    </Async>
  )
}
export function Supervision() {
  const query = useData('dashboard', () => dashboardService.getOverview())
  return (
    <Async query={query}>
      {(d) => (
        <div className="stack">
          <PageTitle title="业务监管" sub="按科室汇总 · 不含医疗报告正文" />
          <Metrics
            items={(['unassigned', 'pending', 'overdue', 'review'] as const).map((key, i) => ({
              label: ['未分派任务', '未签收任务', '逾期任务', '审核积压'][i],
              value: d.departments.reduce((sum, x) => sum + x[key], 0),
              unit: '',
              route: '',
            }))}
          />
          <div className="section-grid">
            <Card title="任务分布">
              <Chart type="ring" data={d.taskStats} />
            </Card>
            <Card title="科室任务量对比">
              <Chart type="bar" data={d.departments.map((x) => ({ label: x.name, value: x.tasks }))} />
            </Card>
          </div>
          <DepartmentsTable d={d} />
        </div>
      )}
    </Async>
  )
}
