import { useState } from 'react'
import dayjs from 'dayjs'
import { Link, useSearchParams, useNavigate } from 'react-router-dom'
import { Button, Calendar, Card, Drawer, Modal, Radio, Tabs } from '@arco-design/web-react'
import type { Output } from '@/contracts/api'
import type { ChangeView } from '@/contracts/clinical'
import { appointmentService, followupTaskService } from '@/services'
import { useData, useList } from '@/hooks/data'
import { useMe } from '@/stores/session'
import { DataTable, PageTitle, col, Status } from '@/components/common/Views'
import { CancelBooking, ChangeCard, ChooseTask } from '@/components/business/NurseActions'
import { Async } from '@/pages/exception/Exception'
import { fmt, today } from '@/utils/period'
import { options } from '@/utils/labels'
type Booking = Output<'appointments'>['items'][number]
export function AppointmentList({ patientId }: { patientId?: string }) {
  const list = useList('appointments', appointmentService.list, { patientId })
  const me = useMe(),
    nurse = me.role === 'NURSE'
  return (
    <DataTable<Booking>
      state={list}
      width={1020}
      filters={{
        placeholder: '患者、项目或医院',
        date: true,
        statuses: options('BOOKED', 'FULFILLED', 'CANCELLED'),
      }}
      columns={[
        col('患者', (r) => r.patient.name, 100),
        col('预约日期', (r) => r.date, 125),
        col('时段', (r) => r.slot, 80),
        col('检查项目', (r) => r.exam, 120),
        col('检查医院', (r) => r.hospital),
        col('状态', (r) => <Status value={r.status} />, 100),
        col('任务关联', (r) => (r.linked ? '已关联' : r.taskId ? '待关联' : '未登记任务'), 110),
        col(
          '操作',
          (r) => (
            <div className="actions">
              <Link to={(nurse ? '/nurse/tasks/' : '/doctor/followups/') + r.roundId}>
                {r.linked
                  ? '查看轮次'
                  : r.status === 'BOOKED' &&
                      r.ownerId === me.id &&
                      me.permissions.includes('appointment.manage')
                    ? '关联预约'
                    : '查看'}
              </Link>
              {r.status === 'BOOKED' && r.ownerId === me.id && <CancelBooking a={r} compact />}
              {r.status === 'CANCELLED' && (
                <Button type="text" onClick={() => Modal.info({ title: '取消原因', content: r.reason })}>
                  取消记录
                </Button>
              )}
            </div>
          ),
          210,
        ),
      ]}
    />
  )
}
function Changes() {
  const list = useList('changes', appointmentService.listChanges, {}, true)
  const [id, setId] = useState('')
  const current = list.items.find((c) => c.id === id)
  return (
    <>
      <DataTable<ChangeView>
        state={list}
        width={960}
        filters={{
          placeholder: '患者或申请原因',
          statuses: options('PENDING', 'PROCESSING', 'APPROVED', 'REJECTED', 'CANCELLED'),
        }}
        columns={[
          col('患者', (r) => r.patient.name),
          col('原预约', (r) => r.originalDate, 126),
          col('希望日期', (r) => r.desiredDate, 126),
          col('审批范围', (r) => (r.needsDoctor ? '需医生审核' : '计划内协调')),
          col('状态', (r) => <Status value={r.status} />, 120),
          col('提交时间', (r) => fmt(r.createdAt), 166),
          col(
            '操作',
            (r) => (
              <Button type="text" onClick={() => setId(r.id)}>
                协调详情
              </Button>
            ),
            114,
          ),
        ]}
      />
      <Drawer title="改期协调" width={530} footer={null} visible={!!current} onCancel={() => setId('')}>
        {current && <ChangeCard c={current} ownerId={current.ownerId} />}
      </Drawer>
    </>
  )
}
function BookingCalendar() {
  const [month, setMonth] = useState(() => dayjs(today()).startOf('month'))
  const first = month.subtract(month.day(), 'day')
  const range = { from: first.format('YYYY-MM-DD'), to: first.add(41, 'day').format('YYYY-MM-DD') }
  const query = useData('calendar', () => appointmentService.listCalendar(range), range)
  return (
    <Card>
      <Async query={query}>
        {(items) => (
          <div className="calendar-box">
            <Calendar
              pageShowDate={month}
              onPanelChange={(day) => setMonth(day.startOf('month'))}
              modes={['month']}
              dateInnerContent={(day) => (
                <div>
                  {items
                    .filter((a) => a.date === day.format('YYYY-MM-DD'))
                    .map((a) => (
                      <Link key={a.id} className="calendar-event clip" to={'/nurse/tasks/' + a.roundId}>
                        {a.slot} {a.patient.name}
                      </Link>
                    ))}
                </div>
              )}
            />
          </div>
        )}
      </Async>
    </Card>
  )
}
export function Appointments() {
  const [params, set] = useSearchParams(),
    [view, setView] = useState('table')
  const navigate = useNavigate(),
    me = useMe()
  const tab = params.get('tab') ?? 'bookings'
  const tasks = useData(
    'bookable',
    () => followupTaskService.activeOptions(),
    null,
    me.permissions.includes('appointment.manage'),
  )
  const pending = useData('pending-changes', () =>
    appointmentService.listChanges({ pageSize: 1, status: 'PENDING' }),
  )
  return (
    <div className="stack">
      <PageTitle title="预约管理">
        {me.permissions.includes('appointment.manage') && (
          <ChooseTask
            tasks={tasks.data?.items.filter((t) => t.ownerId === me.id && !t.appointment) ?? []}
            label="登记或关联预约"
            onPick={(t) => navigate('/nurse/tasks/' + t.roundId)}
          />
        )}
      </PageTitle>
      <div className="view-tabs">
        <Tabs
          activeTab={tab}
          onChange={(v) => set({ tab: v })}
          extra={
            tab === 'bookings' ? (
              <Radio.Group
                type="button"
                value={view}
                onChange={setView}
                options={[
                  { label: '表格', value: 'table' },
                  { label: '日历', value: 'calendar' },
                ]}
              />
            ) : undefined
          }
        >
          <Tabs.TabPane key="bookings" title="检查预约" />
          <Tabs.TabPane
            key="changes"
            title={
              <span>
                改期申请 {!!pending.data?.total && <span className="count">{pending.data.total}</span>}
              </span>
            }
          />
        </Tabs>
      </div>
      {tab === 'changes' ? <Changes /> : view === 'table' ? <AppointmentList /> : <BookingCalendar />}
    </div>
  )
}
