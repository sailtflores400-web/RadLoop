import { allow, checkVersion, ensure, find, reference, requireRow } from '../repositories/schema'
import { event, log, matches, notify, paginate, type Handlers } from './context'
import { activePlan, overdue } from './views'

// Duty is a queue-level grant. It never gives a nurse another person's signing rights,
// and does not grant access to the patient's reports or the full clinical task.
export const dutyHandlers: Handlers<'duty' | 'remindDuty'> = {
  duty({ db, me }, q) {
    const rows = db.tasks.flatMap((t) => {
      if (
        t.ownerId ||
        !me.dutyDepartments.includes(t.departmentId) ||
        !['PENDING_ASSIGNMENT', 'PENDING_ACCEPTANCE'].includes(t.status)
      )
        return []
      const p = requireRow(db.patients, t.patientId)
      const assignedName = find(db.users, t.assignedId)?.name ?? null
      if (!matches(q, p.number, assignedName) || (q.status && q.status !== t.status)) return []
      return [
        {
          id: t.id,
          version: t.version,
          patientNumber: p.number,
          department: p.departmentName,
          period: activePlan(db, t.roundId).period,
          assignedName,
          status: t.assignedId ? ('PENDING_ACCEPTANCE' as const) : ('PENDING_ASSIGNMENT' as const),
          overdue: overdue(db, requireRow(db.rounds, t.roundId)),
          lastReminderAt:
            db.events.find((e) => e.roundId === t.roundId && e.title === '值守催办')?.at ?? null,
        },
      ]
    })
    return paginate(rows, q)
  },
  remindDuty(ctx, b, id) {
    const { db, me } = ctx,
      t = requireRow(db.tasks, id)
    allow(me.dutyDepartments.includes(t.departmentId), '未获本科室值守授权')
    checkVersion(t, b.expectedVersion)
    ensure(
      !t.ownerId && ['PENDING_ASSIGNMENT', 'PENDING_ACCEPTANCE'].includes(t.status),
      '任务已签收，不再需要值守催办',
    )
    const p = requireRow(db.patients, t.patientId)
    const recipient = t.assignedId ?? p.doctorId
    const label = t.assignedId ? '签收' : '分派'
    notify(
      db,
      recipient,
      t.assignedId ? 'NURSE' : 'DOCTOR',
      '科室值守催办',
      me.name + ' 提醒您处理 ' + p.number + ' 的任务' + label + '。',
      (t.assignedId ? '/nurse/tasks/' : '/doctor/followups/') + t.roundId,
    )
    event(ctx, t.roundId, '值守催办', '提醒 ' + requireRow(db.users, recipient).name + ' ' + label)
    log(ctx, '值守催办' + label, id)
    return reference(t)
  },
}
