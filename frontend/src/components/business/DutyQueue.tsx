import { Alert, Button, Drawer, Tag } from '@arco-design/web-react'
import { IconClockCircle } from '@arco-design/web-react/icon'
import { useSearchParams } from 'react-router-dom'
import type { Output } from '@/contracts/api'
import { followupTaskService } from '@/services'
import { useList } from '@/hooks/data'
import { useMe } from '@/stores/session'
import { fmt, periodText } from '@/utils/period'
import { options } from '@/utils/labels'
import { DataTable, col, Status } from '@/components/common/Views'
import { Command } from '@/components/forms/Command'
type Item = Output<'duty'>['items'][number]
function QueueTable() {
  const state = useList('duty-queue', followupTaskService.listDuty)
  return (
    <div className="stack">
      <Alert content="首次签收前由科室值守人员跟进。催办仅发送提醒，签收后任务自动移出队列。" />
      <DataTable<Item>
        state={state}
        filters={{
          placeholder: '档案编号或分派护士',
          statuses: options('PENDING_ASSIGNMENT', 'PENDING_ACCEPTANCE'),
        }}
        width={865}
        columns={[
          col('档案编号', (v) => v.patientNumber, 104),
          col('所属科室', (v) => v.department, 110),
          col(
            '计划时间',
            (v) => (
              <>
                {periodText(v.period)} {v.overdue && <Tag color="red">逾期</Tag>}
              </>
            ),
            165,
          ),
          col('阶段', (v) => <Status value={v.status} />, 100),
          col('已分派给', (v) => v.assignedName ?? '—', 100),
          col('最近催办', (v) => fmt(v.lastReminderAt), 155),
          col(
            '操作',
            (v) => (
              <Command
                label={v.assignedName ? '催办签收' : '催办分派'}
                type="text"
                submit={() => followupTaskService.remindDuty(v.id, { expectedVersion: v.version })}
                success="已发送值守提醒"
              >
                提醒{v.assignedName ?? '主管医生'}处理档案 {v.patientNumber} 的随访任务？
              </Command>
            ),
            110,
          ),
        ]}
      />
    </div>
  )
}
export function DutyQueue() {
  const me = useMe()
  const [params, set] = useSearchParams()
  if (!me.permissions.includes('followup.duty') || !me.dutyDepartments.length) return null
  const visible = params.get('queue') === '1'
  function toggle(open: boolean) {
    const next = new URLSearchParams(params)
    if (open) next.set('queue', '1')
    else next.delete('queue')
    set(next, { replace: true })
  }
  return (
    <>
      <Button icon={<IconClockCircle />} onClick={() => toggle(true)}>
        科室值守
      </Button>
      <Drawer
        title="科室值守队列"
        width={990}
        visible={visible}
        footer={null}
        unmountOnExit
        onCancel={() => toggle(false)}
      >
        {visible && <QueueTable />}
      </Drawer>
    </>
  )
}
