import { mockEnabled } from '@/app/config'
import { AssignmentInbox } from '@/components/business/Arrangements'
import { Link, useNavigate } from 'react-router-dom'
import { Button, Tabs, Tag } from '@arco-design/web-react'
import { IconPlus } from '@arco-design/web-react/icon'
import { followupPlanService, followupTaskService } from '@/services'
import { useList } from '@/hooks/data'
import { useMe, useCan } from '@/stores/session'
import { DataTable, col, Status, PageTitle } from '@/components/common/Views'
import { Register, Assign } from '@/components/business/DoctorActions'
import { DutyQueue } from '@/components/business/DutyQueue'
import { Accept } from '@/components/business/NurseActions'
import type { RoundView, TaskView } from '@/contracts/clinical'
import { periodText } from '@/utils/period'
import { options, taskOptions } from '@/utils/labels'

export function Rounds({ patientId }: { patientId?: string }) {
  const me = useMe(),
    doctor = me.role === 'DOCTOR',
    navigate = useNavigate()
  const list = useList('rounds', followupPlanService.list, { patientId }, true)
  const create = useCan('followup.plan')
  const path = doctor ? '/doctor/followups/' : '/nurse/tasks/'
  return (
    <div className="stack">
      {!patientId && (
        <PageTitle title="随访管理" sub="医疗计划与执行任务">
          {create && (
            <Button icon={<IconPlus />} type="primary" onClick={() => navigate(path + 'new')}>
              新建随访计划
            </Button>
          )}
        </PageTitle>
      )}
      <DataTable<RoundView>
        state={list}
        width={1150}
        filters={{
          placeholder: '患者、目标或检查项目',
          statuses: [
            { value: 'OPEN', label: '进行中' },
            { value: 'COMPLETED', label: '已完成' },
          ],
          kinds: [
            { value: 'LIVE', label: '有效执行任务' },
            { value: 'UNREGISTERED', label: '未登记任务' },
            { value: 'OVERDUE', label: '已逾期' },
            ...taskOptions,
          ],
          kindLabel: '执行状态',
        }}
        columns={[
          col('患者', (r) => <Link to={path + r.id}>{r.patient.name}</Link>, 90),
          col(
            '随访对象',
            (r) => (
              <>
                {r.target.label}
                <p className="small soft">
                  {r.target.identifier} · 第 {r.sequence} 轮
                </p>
              </>
            ),
            158,
          ),
          col('检查项目', (r) => r.plan.exam, 108),
          col(
            '有效计划',
            (r) => (
              <div>
                {periodText(r.plan.period)} {r.overdue && <Tag color="red">逾期</Tag>}
              </div>
            ),
            205,
          ),
          col('任务状态', (r) => (r.task ? <Status value={r.task.status} /> : <Tag>未登记</Tag>), 110),
          col('责任护士', (r) => r.task?.ownerName ?? (r.task ? '科室值守' : '—'), 110),
          col(
            '预约',
            (r) =>
              me.permissions.includes('appointment.read')
                ? (r.appointments.find((a) => a.status !== 'CANCELLED')?.date ?? '未预约')
                : '—',
            120,
          ),
          col(
            '操作',
            (r) => (
              <div className="actions">
                <Link to={path + r.id}>查看</Link>
                {doctor && (
                  <>
                    <Register round={r} compact />
                    <Assign r={r} compact />
                  </>
                )}
              </div>
            ),
            188,
          ),
        ]}
      />
    </div>
  )
}
const tabs = [
  { value: 'ALL', label: mockEnabled ? '全部任务' : '全部在办' },
  { value: 'PENDING_ACCEPTANCE', label: '待签收' },
  { value: 'IN_PROGRESS', label: '执行中' },
  { value: 'UNCONTACTED', label: '待联系' },
  { value: 'OVERDUE', label: '逾期' },
  { value: 'SUPPLEMENT', label: '待补材料' },
  { value: 'PENDING_REVIEW', label: '待医生审核' },
  { value: 'COMPLETED', label: '已完成' },
]
const taskKinds = ['SUPPLEMENT', 'OVERDUE', 'UNCONTACTED']
export function Tasks() {
  const canBook = useCan('appointment.read')
  const state = useList('tasks', followupTaskService.list, {}, true)
  const active =
    state.params.kind && taskKinds.includes(state.params.kind)
      ? state.params.kind
      : (state.params.status ?? 'ALL')
  const filtered = !!(state.params.keyword || state.params.status || state.params.kind)
  return (
    <div className="stack">
      <PageTitle title="随访任务">
        <DutyQueue />
      </PageTitle>
      {!mockEnabled && <AssignmentInbox />}
      <DataTable<TaskView>
        state={state}
        title={mockEnabled ? undefined : '我负责的任务'}
        extra={
          !mockEnabled &&
          state.result.data && (
            <span className="small muted">
              {filtered ? '筛选结果' : '已接手且在办'} · {state.result.data.total} 项
            </span>
          )
        }
        emptyText={
          mockEnabled
            ? undefined
            : filtered
              ? '我负责的在办任务中没有符合条件的记录，请调整筛选条件。'
              : '暂未接手在办任务。签收后任务会显示在这里，完成或移交后移出。'
        }
        width={mockEnabled ? 955 : 818}
        filters={{ placeholder: '患者、目标或检查项目' }}
        columns={[
          col(
            '患者',
            (r) => (
              <Link className="task-patient" to={'/nurse/tasks/' + r.roundId}>
                {r.patient.name}
              </Link>
            ),
            104,
          ),
          col('复查项目 / 对象', (r) => (
            <div className="task-exam">
              <b>{r.plan.exam}</b>
              <p className="small muted">
                {r.target.label} · 第 {r.round.sequence} 轮
              </p>
            </div>
          )),
          col(
            '复查时间',
            (r) => (
              <>
                {periodText(r.plan.period)} {r.overdue && <Tag color="red">逾期</Tag>}
              </>
            ),
            162,
          ),
          col(
            '执行状态',
            (r) => (
              <div className="wrap">
                <Status value={r.status} />
                {r.needsSupplement && <Tag color="orange">待补材料</Tag>}
                {r.pendingHandover && <Tag>交接中</Tag>}
                {!mockEnabled && r.status === 'IN_PROGRESS' && !r.contacted && <Tag>待联系</Tag>}
              </div>
            ),
            161,
          ),
          col('预约日期', (r) => (canBook ? (r.appointment?.date ?? '未关联预约') : '—'), 126),
          ...(mockEnabled ? [col<TaskView>('责任人', (r) => r.ownerName ?? '科室值守', 105)] : []),
          col(
            '操作',
            (r) => (
              <div className="actions">
                <Link to={'/nurse/tasks/' + r.roundId}>查看</Link>
                <Accept task={r} compact />
              </div>
            ),
            mockEnabled ? 144 : 78,
          ),
        ]}
      >
        <Tabs
          activeTab={active}
          onChange={(v) =>
            state.filter({
              status: v === 'ALL' || taskKinds.includes(v) ? undefined : v,
              kind: taskKinds.includes(v) ? v : undefined,
            })
          }
        >
          {tabs
            .filter((t) => mockEnabled || !['PENDING_ACCEPTANCE', 'COMPLETED'].includes(t.value))
            .map((t) => (
              <Tabs.TabPane key={t.value} title={t.label} />
            ))}
        </Tabs>
        {state.params.kind === 'AWAITING_EXAM' && (
          <Tag closable className="mb" onClose={() => state.filter({ kind: undefined })}>
            待复查
          </Tag>
        )}
      </DataTable>
    </div>
  )
}
export const reportTypes = options('ORIGINAL', 'CONSULT', 'RECHECK', 'SUPPLEMENT')
