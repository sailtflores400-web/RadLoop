import { useState } from 'react'
import { Alert, Button, Card, Input, Pagination, Select } from '@arco-design/web-react'
import { useSearchParams } from 'react-router-dom'
import { useAction, useData, useList } from '@/hooks/data'
import { followupPlanService, feedbackService } from '@/services'
import { Async } from '@/pages/exception/Exception'
import { disputeLabel } from '@/components/business/FeedbackReview'
import { Status } from '@/components/common/Views'
import { fmt } from '@/utils/period'
import { useRoundChoice } from './useRoundChoice'

export function PatientFeedback() {
  const [search] = useSearchParams()
  const initial = search.get('round') ?? undefined
  return <FeedbackForm key={initial} initial={initial} />
}

function FeedbackForm({ initial }: { initial?: string }) {
  const tasks = useData('feedback-rounds', () => followupPlanService.feedbackOptions())
  const list = useList('feedback', feedbackService.list)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const action = useAction()
  const { options, taskId, selected, choose, unavailable } = useRoundChoice(tasks.data?.items, initial)
  const byTask = new Map(options.map((c) => [c.value, c.label]))
  // Keep a withdrawn task's unsent text visible, without offering to send it to
  // another team. Only a draft started before any selection can move once.
  const key = taskId ?? ''
  const content = drafts[key] ?? ''
  const setContent = (value: string) => setDrafts((old) => ({ ...old, [key]: value }))
  function selectTask(id: string) {
    if (!key && !unavailable && content) setDrafts({ [id]: content })
    choose(id)
  }
  return (
    <div className="stack">
      <Card title="联系医护">
        <Async query={tasks}>
          {() => (
            <div className="stack">
              <Select
                placeholder="选择关联随访"
                dropdownMenuClassName="round-options"
                value={selected?.value}
                renderFormat={() => selected?.title}
                options={options.map(({ value, label, status }) => ({
                  value,
                  label: status === 'COMPLETED' ? label + ' · 已完成' : label,
                }))}
                onChange={selectTask}
                disabled={action.busy}
              />
              {!options.length ? (
                <Alert content="暂无可留言的公开随访安排" />
              ) : !unavailable && !selected ? (
                <p className="muted">请选择要咨询的复查对象和轮次，留言会发送给对应的医护人员。</p>
              ) : !selected ? (
                <Alert
                  type="warning"
                  content="原安排已不可用，请核实后重新选择。留言草稿不会带到其他任务。"
                />
              ) : (
                <span className="small muted">
                  {selected.label}
                  <br />
                  {['IN_PROGRESS', 'PENDING_REVIEW'].includes(selected.status)
                    ? '由责任护士接收，需要时转交主管医生。'
                    : '由主管医生接收，留言不会改变随访进度。'}
                </span>
              )}
              {selected && (
                <p className="small muted">
                  普通留言不会暂停审核。登记、材料或评价有误，请从随访详情选择「反馈登记或材料问题」。
                </p>
              )}
              <Input.TextArea
                placeholder="请输入想向医生或护士反馈的问题"
                maxLength={1000}
                showWordLimit
                autoSize={{ minRows: 4, maxRows: 10 }}
                value={content}
                disabled={action.busy}
                onChange={setContent}
              />
              <Button
                long
                type="primary"
                size="large"
                loading={action.busy}
                disabled={!content.trim() || !selected}
                onClick={() =>
                  selected &&
                  action.run(
                    () => feedbackService.create({ taskId: selected.value, content }),
                    '反馈已发送',
                    () => setContent(''),
                  )
                }
              >
                发送反馈
              </Button>
            </div>
          )}
        </Async>
      </Card>
      <Async query={list.result}>
        {(d) => (
          <>
            {d.items.map((f) => (
              <Card key={f.id} title={fmt(f.createdAt)} extra={<Status value={f.status} />}>
                {byTask.has(f.taskId) && <p className="small muted mb">{byTask.get(f.taskId)}</p>}
                {f.dispute && (
                  <p className="small">
                    {disputeLabel(f)}
                    {f.status !== 'RESOLVED' && ' · 等待医护核实'}
                  </p>
                )}
                <p className="pre">{f.content}</p>
                {f.replies.map((x, i) => (
                  <div key={i} className="note-box tint mt">
                    <b>
                      {x.author} · {fmt(x.at)}
                    </b>
                    <p>{x.content}</p>
                  </div>
                ))}
              </Card>
            ))}
            {d.total > d.pageSize && <Pagination {...list.pagination} />}
          </>
        )}
      </Async>
    </div>
  )
}
