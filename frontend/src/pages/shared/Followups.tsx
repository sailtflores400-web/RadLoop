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
  { value: 'ALL', label: '全部任务' },
  { value: 'PENDING_ACCEPTANCE', label: '待签收' },
  { value: 'IN_PROGRESS', label: '执行中' },
  { value: 'SUPPLEMENT', label: '待补材料' },
  { value: 'PENDING_REVIEW', label: '待医生审核' },
  { value: 'COMPLETED', label: '已完成' },
]
export function Tasks() {
  const canBook = useCan('appointment.read')
  const state = useList('tasks', followupTaskService.list, {}, true)
  const active = state.params.kind === 'SUPPLEMENT' ? 'SUPPLEMENT' : (state.params.status ?? 'ALL')
  return (
    <div className="stack">
      <PageTitle title="随访任务">
        <DutyQueue />
      </PageTitle>
      {!mockEnabled && <AssignmentInbox />}
      <DataTable<TaskView>
        state={state}
        width={1040}
        filters={{ placeholder: '患者、目标或检查项目' }}
        columns={[
          col('患者', (r) => <Link to={'/nurse/tasks/' + r.roundId}>{r.patient.name}</Link>, 92),
          col(
            '复查项目 / 对象',
            (r) => (
              <>
                {r.plan.exam}
                <p className="small soft">{r.target.label}</p>
              </>
            ),
            165,
          ),
          col(
            '有效时间',
            (r) => (
              <>
                {periodText(r.plan.period)} {r.overdue && <Tag color="red">逾期</Tag>}
              </>
            ),
            210,
          ),
          col(
            '执行状态',
            (r) => (
              <div className="wrap">
                <Status value={r.status} />
                {r.needsSupplement && <Tag color="orange">待补材料</Tag>}
              </div>
            ),
            130,
          ),
          col('预约日期', (r) => (canBook ? (r.appointment?.date ?? '未预约') : '—'), 124),
          col('责任人', (r) => r.ownerName ?? '科室值守', 105),
          col(
            '操作',
            (r) => (
              <div className="actions">
                <Link to={'/nurse/tasks/' + r.roundId}>查看</Link>
                <Accept task={r} compact />
              </div>
            ),
            165,
          ),
        ]}
      >
        <Tabs
          activeTab={active}
          onChange={(v) =>
            state.filter({
              status: ['ALL', 'SUPPLEMENT'].includes(v) ? undefined : v,
              kind: v === 'SUPPLEMENT' ? v : undefined,
            })
          }
        >
          {tabs
            .filter((t) => mockEnabled || !['PENDING_ACCEPTANCE', 'COMPLETED'].includes(t.value))
            .map((t) => (
              <Tabs.TabPane key={t.value} title={t.label} />
            ))}
        </Tabs>
        {state.params.kind && state.params.kind !== 'SUPPLEMENT' && (
          <Tag closable className="mb" onClose={() => state.filter({ kind: undefined })}>
            {state.params.kind === 'OVERDUE'
              ? '逾期未处理'
              : state.params.kind === 'AWAITING_EXAM'
                ? '待复查'
                : '待联系'}
          </Tag>
        )}
      </DataTable>
    </div>
  )
}
export const reportTypes = options('ORIGINAL', 'CONSULT', 'RECHECK', 'SUPPLEMENT')
