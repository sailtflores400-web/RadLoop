import { Avatar, Button, Card, Drawer, Tabs } from '@arco-design/web-react'
import { IconArrowRight } from '@arco-design/web-react/icon'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useData, useList } from '@/hooks/data'
import { handoverService, followupTaskService } from '@/services'
import { useMe } from '@/stores/session'
import { DataTable, Info, col, PageTitle, Status } from '@/components/common/Views'
import { Command, reasonField } from '@/components/forms/Command'
import { ChooseTask } from '@/components/business/NurseActions'
import type { Handover } from '@/contracts/clinical'
import { fmt } from '@/utils/period'

function Direction({ h }: { h: Handover }) {
  return (
    <div className="row">
      <Avatar size={28} className="person">
        {h.fromName[0]}
      </Avatar>
      {h.fromName}
      <IconArrowRight className="soft" />
      <Avatar size={28} className="person">
        {h.toName[0]}
      </Avatar>
      {h.toName}
    </div>
  )
}
function Decisions({ h }: { h: Handover }) {
  const me = useMe(),
    mine = h.fromId === me.id
  const task = useData(
    'handover-task',
    () => followupTaskService.getById(h.taskId),
    h.taskId,
    h.status === 'ACCEPTED' && !mine && me.permissions.includes('followup.read'),
  )
  if (h.status === 'ACCEPTED' && task.data)
    return <Link to={'/nurse/tasks/' + task.data.roundId}>查看任务</Link>
  if (h.status !== 'PENDING' || !me.permissions.includes('handover.accept')) return null
  return mine ? (
    <Command label="撤销交接" submit={() => handoverService.cancel(h.id, { expectedVersion: h.version })}>
      确认撤销尚未生效的交接？
    </Command>
  ) : (
    <div className="actions">
      <Command
        label="接受交接"
        type="primary"
        submit={() => handoverService.accept(h.id, { expectedVersion: h.version })}
        success="交接完成，责任已更新"
      >
        接收后您将承担 {h.patientName} 的随访任务，原责任人将失去执行权限。
      </Command>
      <Command
        label="拒绝交接"
        status="danger"
        fields={[reasonField('拒绝原因')]}
        submit={(v) => handoverService.reject(h.id, { reason: v.reason, expectedVersion: h.version })}
      />
    </div>
  )
}
export function Handovers() {
  const list = useList('handovers', handoverService.list)
  const [id, setId] = useState('')
  const h = list.items.find((h) => h.id === id)
  const me = useMe(),
    navigate = useNavigate()
  const tasks = useData(
    'transfer-tasks',
    () => followupTaskService.activeOptions(),
    null,
    me.permissions.includes('handover.accept'),
  )
  return (
    <div className="stack">
      <PageTitle title="任务交接">
        {me.permissions.includes('handover.accept') && (
          <ChooseTask
            label="发起交接"
            tasks={tasks.data?.items.filter((t) => t.ownerId === me.id && !t.pendingHandover) ?? []}
            onPick={(t) => navigate('/nurse/tasks/' + t.roundId)}
          />
        )}
      </PageTitle>
      <DataTable<Handover>
        state={list}
        width={965}
        filters={{ placeholder: '患者或交接护士' }}
        columns={[
          col('患者', (r) => r.patientName, 98),
          col('交接方向', (r) => <Direction h={r} />, 246),
          col('交接原因', (r) => r.reason),
          col('发起时间', (r) => fmt(r.createdAt), 165),
          col('状态', (r) => <Status value={r.status} />, 105),
          col(
            '操作',
            (r) => (
              <Button type="text" onClick={() => setId(r.id)}>
                交接详情
              </Button>
            ),
            120,
          ),
        ]}
      >
        <Tabs
          activeTab={list.params.kind ?? 'ALL'}
          onChange={(v) => list.filter({ kind: v === 'ALL' ? undefined : v })}
        >
          <Tabs.TabPane key="ALL" title="全部交接" />
          <Tabs.TabPane key="OUT" title="我发起的" />
          <Tabs.TabPane key="IN" title="待我接收" />
          <Tabs.TabPane key="DONE" title="已完成交接" />
        </Tabs>
      </DataTable>
      <Drawer title="交接详情" width={520} visible={!!h} footer={null} onCancel={() => setId('')}>
        {h && (
          <div className="stack">
            <Card title={h.patientName} extra={<Status value={h.status} />}>
              <Direction h={h} />
              <div className="mt">
                <Info
                  items={[
                    ['原因', h.reason],
                    ['已完成', h.done],
                    ['剩余工作', h.remaining],
                    ['责任状态', h.status === 'ACCEPTED' ? h.toName + ' 已接手' : h.fromName + ' 继续负责'],
                    ['发起时间', fmt(h.createdAt)],
                    ['处理时间', fmt(h.decidedAt)],
                    ['处理意见', h.response],
                  ]}
                />
              </div>
            </Card>
            <Decisions h={h} />
          </div>
        )}
      </Drawer>
    </div>
  )
}
