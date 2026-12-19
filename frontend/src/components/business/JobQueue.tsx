import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { Alert, Popover } from '@arco-design/web-react'
import { mockEnabled } from '@/app/config'
import { auditService, arrangementService } from '@/services'
import { refresh, useData, useList } from '@/hooks/data'
import { useMe } from '@/stores/session'
import { Command, reasonField } from '@/components/forms/Command'
import { DataTable, Status, col, Ellipsis } from '@/components/common/Views'
import { Async } from '@/pages/exception/Exception'
import { fmt } from '@/utils/period'
import { label, options } from '@/utils/labels'
import type { JobSummary } from '@/contracts/audit'

const active = (status: string) => ['QUEUED', 'RUNNING'].includes(status)
const emptyExtraction = (job: Pick<JobSummary, 'diagnostics'>) =>
  job.diagnostics?.extraction === 'not_mentioned'
function explanation(error: string) {
  if (mockEnabled) return error
  const [stage, code] = error.split(' · ')
  if (code === 'STALE_INPUT') return '原件或对照已变化，旧结果未采用。'
  if (code === 'DISABLED') return '智能核查已关闭。'
  if (stage === 'RECONCILE') return '业务核对未完成，请核实台账和任务记录。'
  if (code === 'UNAVAILABLE' || code === 'TIMEOUT' || code === 'HTTP_429')
    return '模型服务暂不可用，未取得可用候选。'
  if (code === 'INPUT_LIMIT' || code === 'HTTP_400') return '模型无法接收当前输入，请核对原件及长度。'
  if (code === 'IDENTIFIER_IN_TEXT') return '原文疑似包含身份信息，未送交模型。'
  if (
    code?.includes('QUOTE') ||
    code?.includes('REPLACEMENT') ||
    code?.includes('TARGET') ||
    code === 'INVALID_SPAN'
  )
    return '候选引文、目标或版本未通过核对。'
  return '未取得可用的核查结果。'
}
export function JobProgress({ id }: { id: string }) {
  const me = useMe(),
    sent = useRef('')
  const query = useData(
    'audit-job',
    () => auditService.getJob(id),
    id,
    true,
    (job) => (job && active(job.status) ? 2500 : false),
  )
  useEffect(() => {
    if (!query.data || active(query.data.status) || sent.current === id) return
    sent.current = id
    void refresh()
  }, [id, query.data])
  return (
    <Async query={query}>
      {(job) => (
        <Alert
          type={
            active(job.status)
              ? 'info'
              : job.status === 'SUCCEEDED' && !emptyExtraction(job)
                ? 'success'
                : 'warning'
          }
          title={'核查任务 ' + job.id.slice(0, 8) + ' · ' + label(job.status)}
          content={
            <div>
              {active(job.status) ? (
                <div>
                  {job.diagnostics?.canTransfer
                    ? '原配置已更改，请在任务记录中核实并切换配置。'
                    : '正在核查 ' + job.versionIds.length + ' 份文档，离开后可在任务记录中查看结果。'}
                  {!mockEnabled && (
                    <p>
                      {job.diagnostics?.stage === 'RECONCILE' ? '台账核对' : '候选提取'} · 已发起{' '}
                      {job.diagnostics?.attempts ?? 0} 次执行
                    </p>
                  )}
                </div>
              ) : (
                <>
                  {(job.processed > 0 || !job.errors.length) && (
                    <span>已处理 {job.processed} 份文档。</span>
                  )}
                  {job.errors.length > 0 && (
                    <span>
                      {[...new Set(job.errors.map(explanation))].join(' ')}请查看原文，可继续人工办理。
                    </span>
                  )}
                  {emptyExtraction(job) && '未提取到相关候选，请核对原文。'}
                  {job.patientId && me.permissions.includes('patient.read') && (
                    <Link to={'/doctor/patients/' + job.patientId + '?tab=reports'}>查看档案与报告</Link>
                  )}
                </>
              )}
            </div>
          }
        />
      )}
    </Async>
  )
}
const outcomes = {
  EMPTY: '未提取到候选的报告',
  LOCATED: '已提取候选的报告',
  FAILED: '处理失败的报告',
}
type Outcome = keyof typeof outcomes
export function isReportOutcome(value: string | null): value is Outcome {
  return value !== null && Object.hasOwn(outcomes, value)
}
export function ReportFilters({ active }: { active?: Outcome }) {
  const me = useMe()
  if (
    mockEnabled ||
    me.role !== 'DOCTOR' ||
    !me.permissions.includes('audit.read') ||
    !me.permissions.includes('report.read')
  )
    return null
  return (
    <div className="actions wrap small">
      {active && <Link to="/doctor/audit">全部核查记录</Link>}
      {(Object.keys(outcomes) as Outcome[]).map((k) =>
        active === k ? null : (
          <Link key={k} to={'/doctor/audit?reportResult=' + k}>
            {outcomes[k]}
          </Link>
        ),
      )}
    </div>
  )
}

function PlanHistory({ job }: { job: JobSummary }) {
  const facts = job.report?.followup
  if (!facts) return '—'
  return (
    <>
      <div>{facts.decisions ? '计划确认或变更 ' + facts.decisions + ' 次' : '未记录本版计划决定'}</div>
      {!!facts.drafts && <span>草稿 {facts.drafts} 份 · </span>}
      <span>在办任务 {facts.tasks} 项</span>
      {facts.roundId && (
        <div>
          <Link to={'/doctor/followups/' + facts.roundId}>查看关联轮次</Link>
        </div>
      )}
    </>
  )
}

export function ReportJobs({ outcome }: { outcome: Outcome }) {
  const list = useList(
    'jobs-' + outcome,
    (q) => auditService.listJobs({ ...q, reportResult: outcome }),
    {},
    'history',
  )
  return (
    <DataTable<JobSummary>
      title={outcomes[outcome]}
      extra={<ReportFilters active={outcome} />}
      state={list}
      filters={{ placeholder: '姓名、报告编号或原文关键词', date: true }}
      emptyText="暂无符合条件的报告"
      columns={[
        col(
          '患者与报告版次',
          (j) =>
            j.report && (
              <div className="report-identity">
                <b>{j.report.patientName}</b>
                <div>
                  {j.report.code} · V{j.report.version}
                </div>
              </div>
            ),
          195,
        ),
        col('作业提交时间', (j) => fmt(j.createdAt), 160),
        col('最近处理结果', (j) =>
          outcome === 'FAILED'
            ? j.errors.map(explanation).join(' ')
            : outcome === 'EMPTY'
              ? 'AI 未提取到候选'
              : '候选 ' + (j.report?.candidateCount ?? '—') + ' 项，仍需核对原文',
        ),
        col('直接引用本版的随访', (j) => <PlanHistory job={j} />, 200),
        col(
          '操作',
          (j) =>
            j.report && (
              <div className="stack">
                <Link
                  state={{ fromReportQueue: true }}
                  to={'/doctor/reports/' + j.report.reportId + '?versionId=' + j.report.versionId}
                >
                  核对原文
                </Link>
                <Link to={'/doctor/audit?job=' + j.id}>处理记录</Link>
              </div>
            ),
          110,
        ),
      ]}
    >
      <p className="muted mb">
        仅显示当前主管范围内原始报告与会诊的最新版本，按作业提交时间筛选。
        {outcome === 'EMPTY' && '空提取仍可能漏掉建议。'}
        {outcome === 'LOCATED' && '候选含讨论意见，仍可能漏提。请逐项核对目标、条件和时间。'}
        可搜索原文中的项目或部位，关键词未命中也可能有建议。
        查看原文不会登记核实结果，单项目标的决定不能代表整份报告已核实。
      </p>
    </DataTable>
  )
}

export function JobQueue({ onJob, enabled = true }: { onJob?: (id: string) => void; enabled?: boolean }) {
  const me = useMe(),
    list = useList('jobs', auditService.listJobs, { pageSize: 5 }, false, (data) =>
      data?.items.some((j) => active(j.status)) ? 2500 : mockEnabled ? false : 10000,
    )
  return (
    <DataTable<JobSummary>
      title="推理任务队列"
      extra={<ReportFilters />}
      state={list}
      width={mockEnabled ? 880 : 1010}
      filters={{
        search: false,
        statuses: options('QUEUED', 'RUNNING', 'SUCCEEDED', 'PARTIAL_FAILED', 'FAILED', 'CANCELLED'),
      }}
      columns={[
        col(
          '任务编号',
          (j) =>
            j.diagnostics ? (
              <Popover
                trigger="click"
                title="执行记录"
                content={
                  <div className="stack">
                    <span>
                      {j.diagnostics.stage === 'RECONCILE' ? '台账核对' : '候选提取'} ·{' '}
                      {j.diagnostics.source} · {j.diagnostics.provider}
                    </span>
                    <span>
                      契约 {j.diagnostics.contract} · 模型 {j.diagnostics.model ?? '未提供'} · 提示词{' '}
                      {j.diagnostics.prompt ?? '未提供'}
                    </span>
                    <span>
                      总计 {j.diagnostics.attempts} 次尝试 · 等待 {j.diagnostics.waitMs} ms · 已执行{' '}
                      {j.diagnostics.elapsedMs} ms
                    </span>
                  </div>
                }
              >
                <button className="text-link">{j.id.slice(0, 10)}</button>
              </Popover>
            ) : (
              j.id.slice(0, 10)
            ),
          122,
        ),
        col('提交时间', (j) => fmt(j.createdAt), 160),
        col('范围', (j) => label(j.scope), 126),
        col('文档进度', (j) => j.processed + ' / ' + j.documentCount, 96),
        col(
          '状态',
          (j) => (
            <>
              <Status value={j.status} />
              {me.role === 'DOCTOR' && emptyExtraction(j) && <div className="small">未提取到候选</div>}
              {j.diagnostics?.configurationChanged && <div className="small muted">原配置</div>}
            </>
          ),
          110,
        ),
        col('异常摘要', (j) => (
          <Ellipsis
            text={(me.role === 'DOCTOR' ? j.errors.map(explanation) : j.errors).join('；') || '—'}
            width={185}
          />
        )),
        col(
          '操作',
          (j) => (
            <div className="actions">
              {onJob && j.errors.length > 0 && me.role === 'DOCTOR' && (
                <button className="text-link" onClick={() => onJob(j.id)}>
                  查看原因
                </button>
              )}
              {!j.diagnostics?.configurationChanged &&
              ['FAILED', 'PARTIAL_FAILED'].includes(j.status) &&
              (me.role === 'ADMIN' || me.permissions.includes('audit.create')) ? (
                <Command
                  label="重试"
                  disabled={!enabled}
                  type="text"
                  submit={() => auditService.retryJob(j.id, { expectedVersion: j.version })}
                  done={(v) => onJob?.(v.jobId)}
                  success="已重新排队"
                >
                  使用原核查范围与文档版本重新提交？
                </Command>
              ) : onJob ? (
                <button className="text-link" onClick={() => onJob(j.id)}>
                  {me.role === 'DOCTOR' && emptyExtraction(j) ? '核对原文' : '查看进度'}
                </button>
              ) : (
                '—'
              )}
              {!mockEnabled &&
                (!active(j.status) || j.diagnostics?.canTransfer) &&
                me.role === 'DOCTOR' &&
                me.permissions.includes('audit.create') && (
                  <Command
                    label={j.diagnostics?.canTransfer ? '切换配置' : '重新推理'}
                    disabled={!enabled}
                    type="text"
                    fields={[reasonField('重新提取依据')]}
                    submit={(v) =>
                      arrangementService.rerun(j.id, { expectedVersion: j.version, reason: v.reason })
                    }
                    done={(v) => onJob?.(v.id)}
                    success="已按当前版本创建新核查任务"
                  >
                    {j.diagnostics?.canTransfer && <p>将终止旧配置下的排队或过期执行，请核实发送范围。</p>}
                    按当前原件、对照和推理配置重新提取候选，原始尝试和结果保留。
                  </Command>
                )}
            </div>
          ),
          mockEnabled ? 100 : 230,
        ),
      ]}
    />
  )
}
