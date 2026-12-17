import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Card, Drawer, Timeline } from '@arco-design/web-react'
import type { Feedback } from '@/contracts/clinical'
import { feedbackService, followupTaskService } from '@/services'
import { useList, useData } from '@/hooks/data'
import { useMe } from '@/stores/session'
import { DataTable, Status, PageTitle, col, Ellipsis, Info } from '@/components/common/Views'
import { Command, commentField } from '@/components/forms/Command'
import { fmt } from '@/utils/period'
import { options } from '@/utils/labels'

export function FeedbackPage({ patientId }: { patientId?: string }) {
  const list = useList('feedback', feedbackService.list, { patientId }),
    [id, setId] = useState('')
  const f = list.items.find((f) => f.id === id)
  const me = useMe(),
    doctor = me.role === 'DOCTOR'
  const task = useData('feedback-task', () => followupTaskService.getById(f!.taskId), f?.taskId, !!f)
  return (
    <div className="stack">
      {!patientId && <PageTitle title="患者反馈" />}
      <DataTable<Feedback>
        state={list}
        width={840}
        filters={{ placeholder: '搜索患者或反馈原文', statuses: options('OPEN', 'ESCALATED', 'REPLIED') }}
        columns={[
          col('患者', (r) => r.patientName, 108),
          col('反馈原文', (r) => <Ellipsis text={r.content} width={320} />),
          col('处理状态', (r) => <Status value={r.status} />, 132),
          col('反馈时间', (r) => fmt(r.createdAt), 170),
          col(
            '操作',
            (r) => (
              <Button type="text" onClick={() => setId(r.id)}>
                查看详情
              </Button>
            ),
            104,
          ),
        ]}
      />
      <Drawer width={510} visible={!!f} title="反馈详情" footer={null} onCancel={() => setId('')}>
        {f && (
          <div className="stack">
            <Card title={f.patientName} extra={<Status value={f.status} />}>
              <div className="note-box pre">{f.content}</div>
              <div className="mt">
                <Info
                  items={[
                    ['反馈时间', fmt(f.createdAt)],
                    [
                      '关联任务',
                      task.data ? (
                        <Link to={(doctor ? '/doctor/followups/' : '/nurse/tasks/') + task.data.roundId}>
                          {task.data.plan.exam + ' · ' + task.data.target.label}
                        </Link>
                      ) : (
                        f.taskId
                      ),
                    ],
                  ]}
                />
              </div>
            </Card>
            <Card title="处理记录">
              {f.replies.length ? (
                <Timeline>
                  {f.replies.map((v, i) => (
                    <Timeline.Item key={i} label={fmt(v.at)}>
                      <b>{v.author}</b>
                      <p className="pre">{v.content}</p>
                    </Timeline.Item>
                  ))}
                </Timeline>
              ) : (
                <p className="muted">暂无处理记录</p>
              )}
            </Card>
            <div className="actions">
              {f.status !== 'REPLIED' && (f.status !== 'ESCALATED' || doctor) && (
                <Command
                  label="回复患者"
                  type="primary"
                  fields={[commentField('回复内容', 'content')]}
                  submit={(v) =>
                    feedbackService.reply(f.id, { expectedVersion: f.version, content: v.content })
                  }
                  success="回复已发送"
                />
              )}
              {!doctor && f.status === 'OPEN' && (
                <Command
                  label="提交医生"
                  fields={[commentField('转交说明')]}
                  submit={(v) =>
                    feedbackService.escalate(f.id, { expectedVersion: f.version, comment: v.comment })
                  }
                />
              )}
            </div>
          </div>
        )}
      </Drawer>
    </div>
  )
}
