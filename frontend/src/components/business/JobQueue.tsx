import { useEffect, useRef } from 'react'
import { Alert, Progress, Popover } from '@arco-design/web-react'
import { useQuery } from '@tanstack/react-query'
import { mockEnabled } from '@/app/config'
import { auditService, arrangementService } from '@/services'
import { refresh, useList } from '@/hooks/data'
import { useMe } from '@/stores/session'
import { Command, reasonField } from '@/components/forms/Command'
import { DataTable, Status, col, Ellipsis } from '@/components/common/Views'
import { Async } from '@/pages/exception/Exception'
import { fmt } from '@/utils/period'
import { label, options } from '@/utils/labels'
import type { JobSummary } from '@/contracts/audit'

const active = (status: string) => ['QUEUED', 'RUNNING'].includes(status)
export function JobProgress({ id }: { id: string }) {
  const me = useMe(),
    sent = useRef('')
  const query = useQuery({
    queryKey: [me.id, 'audit-job', id],
    queryFn: () => auditService.getJob(id),
    refetchInterval: (q) => (q.state.data && active(q.state.data.status) ? 750 : false),
    staleTime: 0,
  })
  useEffect(() => {
    if (!query.data || active(query.data.status) || sent.current === id) return
    sent.current = id
    void refresh()
  }, [id, query.data])
  return (
    <Async query={query}>
      {(job) => (
        <Alert
          type={job.status === 'SUCCEEDED' ? 'success' : active(job.status) ? 'info' : 'warning'}
          title={'核查任务 ' + job.id.slice(0, 8) + ' · ' + label(job.status)}
          content={
            <div>
              {active(job.status) ? (
                <div>
                  {job.diagnostics?.canTransfer
                    ? '原配置已更改，请在任务记录中核实并切换配置。'
                    : '正在核查 ' + job.versionIds.length + ' 份文档，离开后可在任务记录中查看结果。'}
                  {mockEnabled ? (
                    <Progress percent={job.status === 'QUEUED' ? 8 : 55} animation showText={false} />
                  ) : (
                    <p>
                      {job.diagnostics?.stage === 'RECONCILE' ? '台账核对' : '候选提取'} · 已发起{' '}
                      {job.diagnostics?.attempts ?? 0} 次执行
                    </p>
                  )}
                </div>
              ) : (
                <span>
                  已处理 {job.processed} 份文档。{job.errors.join('；')}
                </span>
              )}
            </div>
          }
        />
      )}
    </Async>
  )
}
export function JobQueue({ onJob, enabled = true }: { onJob?: (id: string) => void; enabled?: boolean }) {
  const me = useMe(),
    list = useList('jobs', auditService.listJobs, { pageSize: 5 })
  const running = list.items.some((j) => active(j.status))
  const refetch = list.result.refetch
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => void refetch(), 1000)
    return () => clearInterval(timer)
  }, [running, refetch])
  return (
    <DataTable<JobSummary>
      title="推理任务队列"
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
              {j.diagnostics?.configurationChanged && <div className="small muted">原配置</div>}
            </>
          ),
          110,
        ),
        col('异常摘要', (j) => <Ellipsis text={j.errors.join('；') || '—'} width={185} />),
        col(
          '操作',
          (j) => (
            <div className="actions">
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
                  查看进度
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
