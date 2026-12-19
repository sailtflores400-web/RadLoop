import { useState } from 'react'
import { Alert, Card, Select, Tag } from '@arco-design/web-react'
import { dashboardService } from '@/services'
import { useData } from '@/hooks/data'
import { PageTitle, Blank, More } from '@/components/common/Views'
import { Async } from '@/pages/exception/Exception'
import { TodoRows } from '@/components/business/Overview'
import { ContactActions, HandoverButton } from '@/components/business/NurseActions'
import { mockEnabled } from '@/app/config'
export function Assistant() {
  const query = useData('assistant', () => dashboardService.getAssistant()),
    [id, setId] = useState('')
  return (
    <Async query={query}>
      {(data) => {
        const draft = data.drafts.find((d) => d.task.id === id) ?? data.drafts[0]
        return (
          <div className="stack">
            <PageTitle
              title="AI 智能助手"
              sub={mockEnabled ? '模拟建议 · 发送前请人工核实' : '发送前请人工核实'}
            />
            <Card title="当前工作摘要">
              <p className="note-box tint">{data.summary}</p>
            </Card>
            {!data.enabled && (
              <Alert
                type="warning"
                content={
                  mockEnabled
                    ? '智能辅助已关闭，待办和任务处理仍可使用。'
                    : '当前使用业务记录填写的提醒模板，未调用模型。'
                }
              />
            )}
            <div className="section-grid">
              <Card title="重点跟进事项">
                <TodoRows todos={data.priorities} limit={data.priorities.length} />
              </Card>
              <Card title="提醒草稿与交接摘要">
                {draft ? (
                  <div className="stack">
                    <Select
                      value={draft.task.id}
                      onChange={setId}
                      options={data.drafts.map((d) => ({
                        value: d.task.id,
                        label: d.task.patient.name + ' · ' + d.task.target.label,
                      }))}
                    />
                    <div className="note-box">
                      <b>提醒草稿</b>
                      <p>{draft.reminder}</p>
                    </div>
                    <div>
                      <ContactActions t={draft.task} draft={draft.reminder} />
                    </div>
                    <div className="note-box">
                      <b>已完成工作</b>
                      <p>{draft.done}</p>
                      <b>剩余工作</b>
                      <p>{draft.remaining}</p>
                    </div>
                    <div>
                      <HandoverButton
                        t={draft.task}
                        initial={{ done: draft.done, remaining: draft.remaining }}
                      />
                    </div>
                  </div>
                ) : (
                  <Blank />
                )}
              </Card>
            </div>
            <Card
              title={mockEnabled ? '反馈原文与候选信息' : '反馈原文与办理进度'}
              extra={<More to="/nurse/feedback" />}
            >
              {data.pairs.length ? (
                data.pairs.map((p) => (
                  <div key={p.feedback.id} className="section-grid note-box">
                    <div>
                      <b>{p.feedback.patientName}</b>
                      <p>{p.feedback.content}</p>
                    </div>
                    <div>
                      <Tag color="arcoblue">{p.category}</Tag>
                      <p>{p.candidate}</p>
                    </div>
                  </div>
                ))
              ) : (
                <Blank />
              )}
            </Card>
          </div>
        )
      }}
    </Async>
  )
}
