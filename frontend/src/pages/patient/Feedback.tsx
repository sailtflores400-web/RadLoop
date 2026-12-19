import { useState } from 'react'
import { Alert, Button, Card, Input, Pagination, Select } from '@arco-design/web-react'
import { useAction, useData, useList, useFirstOption } from '@/hooks/data'
import { followupPlanService, feedbackService } from '@/services'
import { Async } from '@/pages/exception/Exception'
import { Status } from '@/components/common/Views'
import { fmt } from '@/utils/period'

export function PatientFeedback() {
  const tasks = useData('feedback-rounds', () => followupPlanService.feedbackOptions())
  const list = useList('feedback', feedbackService.list)
  const [content, setContent] = useState('')
  const action = useAction()
  const choices =
    tasks.data?.items.flatMap((r) =>
      r.task
        ? [
            {
              value: r.task.id,
              status: r.task.status,
              label: r.plan.exam + ' · ' + r.target.label + ' · 第 ' + r.sequence + ' 轮',
            },
          ]
        : [],
    ) ?? []
  const [taskId, setTaskId] = useFirstOption(choices[0]?.value)
  const selected = choices.find((option) => option.value === taskId)
  return (
    <div className="stack">
      <Card title="联系医护">
        <Async query={tasks}>
          {() => (
            <div className="stack">
              <Select
                placeholder="选择关联随访"
                value={selected?.value}
                options={choices.map(({ value, label, status }) => ({
                  value,
                  label: status === 'COMPLETED' ? label + ' · 已完成' : label,
                }))}
                onChange={setTaskId}
              />
              {!choices.length ? (
                <Alert content="暂无可留言的公开随访安排" />
              ) : !selected ? (
                <Alert type="warning" content="原安排已不可用，请核实后重新选择" />
              ) : (
                <span className="small muted">
                  {['IN_PROGRESS', 'PENDING_REVIEW'].includes(selected.status)
                    ? '由责任护士接收，需要时转交主管医生。'
                    : '由主管医生接收，留言不会改变随访进度。'}
                </span>
              )}
              <Input.TextArea
                placeholder="请输入想向医生或护士反馈的问题"
                maxLength={1000}
                showWordLimit
                autoSize={{ minRows: 4, maxRows: 10 }}
                value={content}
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
                <p className="pre">{f.content}</p>
                {f.replies.map((x, i) => (
                  <div key={i} className="note-box tint mt">
                    <b>{x.author}</b>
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
