import { useEffect, useRef } from 'react'
import { Alert, Progress } from '@arco-design/web-react'
import { useQuery } from '@tanstack/react-query'
import { auditService } from '@/services'
import { refresh, useList } from '@/hooks/data'
import { useMe } from '@/stores/session'
import { Command } from '@/components/forms/Command'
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
                  正在核查 {job.versionIds.length} 份文档，离开后可在任务记录中查看结果。
                  <Progress percent={job.status === 'QUEUED' ? 8 : 55} animation showText={false} />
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
      width={880}
      filters={{
        search: false,
        statuses: options('QUEUED', 'RUNNING', 'SUCCEEDED', 'PARTIAL_FAILED', 'FAILED', 'CANCELLED'),
      }}
      columns={[
        col('任务编号', (j) => j.id.slice(0, 10), 122),
        col('提交时间', (j) => fmt(j.createdAt), 160),
        col('范围', (j) => label(j.scope), 126),
        col('文档进度', (j) => j.processed + ' / ' + j.documentCount, 96),
        col('状态', (j) => <Status value={j.status} />, 110),
        col('异常摘要', (j) => <Ellipsis text={j.errors.join('；') || '—'} width={185} />),
        col(
          '操作',
          (j) =>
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
            ),
          100,
        ),
      ]}
    />
  )
}
