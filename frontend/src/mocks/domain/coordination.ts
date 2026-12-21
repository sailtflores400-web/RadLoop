import type { Task } from '@/contracts/clinical'
import {
  allow,
  checkVersion,
  ensure,
  insert,
  now,
  record,
  reference,
  requireRow,
  touch,
  valid,
  type DB,
} from '../repositories/schema'
import {
  accessTask,
  can,
  event,
  filters,
  log,
  matches,
  myFeedback,
  notify,
  paginate,
  roundAllowed,
  toPatient,
  type Context,
  type Handlers,
} from './context'
import { activeTask, appointmentMatches, changePlan } from './followups'
import { activePlan, appointmentView, changeView, currentTask } from './views'
export function pendingChange(db: DB, t: Task) {
  return db.changes.find((c) => c.taskId === t.id && ['PENDING', 'PROCESSING'].includes(c.status))
}
function decide(
  ctx: Context,
  id: string,
  version: number,
  mode: 'APPROVED' | 'REJECTED' | 'PROCESSING' | 'CANCELLED',
  comment: string,
) {
  const { db, me } = ctx,
    c = requireRow(db.changes, id),
    t = accessTask(ctx, c.taskId, me.role === 'NURSE')
  const a = requireRow(db.appointments, c.appointmentId)
  checkVersion(c, version)
  activeTask(t)
  ensure(
    a.status === 'BOOKED' && t.appointmentId === a.id && a.date === c.originalDate,
    '原预约有变动，无法处理',
  )
  ensure(['PENDING', 'PROCESSING'].includes(c.status), '改期申请已结束')
  if (mode === 'CANCELLED') {
    allow(me.role === 'PATIENT' && me.patientId === c.patientId)
  } else if (mode === 'PROCESSING') {
    allow(me.role === 'NURSE' && c.status === 'PENDING' && c.needsDoctor)
  } else {
    if (c.status === 'PROCESSING') {
      allow(me.role === 'DOCTOR')
      can(ctx, 'followup.plan')
    } else {
      allow(me.role === 'NURSE')
      can(ctx, 'appointment.manage')
    }
  }
  const p = requireRow(db.patients, t.patientId)
  if (mode === 'APPROVED') {
    if (c.needsDoctor || !appointmentMatches(db, t, c.desiredDate)) {
      allow(me.role === 'DOCTOR' && c.status === 'PROCESSING', '超出有效计划的改期需提交医生审批')
      const r = requireRow(db.rounds, t.roundId)
      changePlan(
        ctx,
        r,
        { precision: 'DAY', date: c.desiredDate },
        activePlan(db, r.id).requirements,
        comment,
        null,
      )
    }
    a.date = c.desiredDate
    touch(a)
  }
  const title = {
    APPROVED: '改期已通过',
    REJECTED: '改期未通过',
    PROCESSING: '改期待医生审核',
    CANCELLED: '患者撤销改期',
  }[mode]
  c.status = mode
  c.response = comment
  touch(c)
  if (mode === 'PROCESSING')
    notify(
      db,
      p.doctorId,
      'DOCTOR',
      title,
      p.name + ' 申请调整至 ' + c.desiredDate,
      '/doctor/followups/' + t.roundId,
    )
  if (me.role !== 'NURSE') notify(db, t.ownerId, 'NURSE', title, comment, '/nurse/appointments')
  // Coordination is a staff handoff. The actual reply follows approval or rejection.
  const progress = mode === 'PROCESSING' ? '已提交医生审核' : comment
  if (me.role !== 'PATIENT') toPatient(db, c.patientId, title, progress, '/patient/followups/' + t.roundId)
  event(ctx, t.roundId, title, progress, true, 'appointment.read')
  log(ctx, title, id)
  return reference(c)
}
export const coordinationHandlers: Handlers<
  | 'appointments'
  | 'book'
  | 'link'
  | 'cancelBooking'
  | 'changes'
  | 'reschedule'
  | 'coordinate'
  | 'approve'
  | 'reject'
  | 'cancelChange'
  | 'contacts'
  | 'contact'
  | 'feedback'
  | 'addFeedback'
  | 'reply'
  | 'escalate'
> = {
  appointments(ctx, q) {
    const { db } = ctx
    const rows = db.appointments
      .filter(
        (a) => roundAllowed(ctx, requireRow(db.rounds, a.roundId)) && filters(q, a, undefined, a.date),
      )
      .map((a) => appointmentView(db, a))
    return paginate(
      rows
        .filter((a) => matches(q, a.patient.name, a.patient.number, a.exam, a.hospital))
        .sort((a, b) => a.date.localeCompare(b.date)),
      q,
    )
  },
  book(ctx, b) {
    const { db } = ctx,
      t = accessTask(ctx, b.taskId, true)
    checkVersion(t, b.expectedVersion)
    activeTask(t)
    ensure(
      !db.appointments.some((a) => a.roundId === t.roundId && a.status === 'BOOKED'),
      '已有有效预约，请直接关联',
      'APPOINTMENT_EXISTS',
    )
    valid(appointmentMatches(db, t, b.date), '预约日期须在有效计划内，超出范围需由医生调整计划')
    const a = insert(db.appointments, {
      ...record(),
      patientId: t.patientId,
      roundId: t.roundId,
      exam: activePlan(db, t.roundId).exam,
      date: b.date,
      slot: b.slot,
      hospital: b.hospital,
      status: 'BOOKED',
      reason: '',
    })
    t.appointmentId = a.id
    touch(t)
    event(ctx, t.roundId, '预约登记', a.date + ' ' + a.slot + ' · ' + a.hospital, true, 'appointment.read')
    toPatient(
      db,
      t.patientId,
      '预约已登记',
      a.date + ' ' + a.slot + ' · ' + a.hospital,
      '/patient/followups/' + t.roundId,
    )
    log(ctx, '登记预约', a.id)
    return reference(a)
  },
  link(ctx, b, id) {
    const { db } = ctx,
      t = accessTask(ctx, b.taskId, true),
      a = requireRow(db.appointments, id)
    activeTask(t)
    checkVersion(a, b.expectedVersion)
    ensure(
      a.patientId === t.patientId &&
        a.roundId === t.roundId &&
        a.exam === activePlan(db, t.roundId).exam &&
        a.status === 'BOOKED' &&
        !t.appointmentId,
      '预约与任务不匹配或已关联',
    )
    t.appointmentId = a.id
    touch(t)
    touch(a)
    event(ctx, t.roundId, '关联已有预约', a.date, true, 'appointment.read')
    log(ctx, '关联预约', a.id)
    toPatient(
      db,
      t.patientId,
      '已关联既有预约',
      a.date + ' · ' + a.hospital,
      '/patient/followups/' + t.roundId,
    )
    return reference(a)
  },
  cancelBooking(ctx, b, id) {
    const { db } = ctx,
      a = requireRow(db.appointments, id),
      task = a.roundId ? currentTask(db, a.roundId) : undefined
    allow(task && task.ownerId === ctx.me.id)
    activeTask(task)
    checkVersion(a, b.expectedVersion)
    ensure(a.status === 'BOOKED' && !pendingChange(db, task), '预约已结束或仍有待处理的改期申请')
    a.reason = b.reason
    a.status = 'CANCELLED'
    touch(a)
    if (task.appointmentId === a.id) {
      task.appointmentId = null
      touch(task)
    }
    event(ctx, task.roundId, '取消预约', b.reason, true, 'appointment.read')
    toPatient(db, a.patientId, '预约已取消', b.reason, '/patient/followups/' + a.roundId)
    log(ctx, '取消预约', id)
    return reference(a)
  },
  changes(ctx, q) {
    const { db } = ctx
    return paginate(
      db.changes
        .filter(
          (c) =>
            roundAllowed(ctx, requireRow(db.rounds, requireRow(db.tasks, c.taskId).roundId)) &&
            filters(q, c) &&
            matches(q, c.reason, requireRow(db.patients, c.patientId).name),
        )
        .map((c) => changeView(ctx, c)),
      q,
    )
  },
  reschedule(ctx, { expectedVersion, ...b }) {
    const { db, me } = ctx,
      a = requireRow(db.appointments, b.appointmentId)
    allow(me.patientId === a.patientId)
    const t = a.roundId ? currentTask(db, a.roundId) : undefined
    ensure(t && a.status === 'BOOKED' && t.appointmentId === a.id, '预约未关联执行任务')
    activeTask(t)
    checkVersion(a, expectedVersion)
    ensure(!pendingChange(db, t), '已有待处理的改期申请')
    valid(b.desiredDate !== a.date, '希望日期须与原预约不同')
    const c = insert(db.changes, {
      ...record(),
      ...b,
      patientId: a.patientId,
      taskId: t.id,
      originalDate: a.date,
      status: 'PENDING',
      response: '',
      needsDoctor: !appointmentMatches(db, t, b.desiredDate),
    })
    notify(
      db,
      t.ownerId,
      'NURSE',
      '收到改期申请',
      me.name + ' 希望调整至 ' + b.desiredDate,
      '/nurse/appointments?tab=changes',
    )
    event(ctx, t.roundId, '提交改期申请', b.desiredDate, true, 'appointment.read')
    log(ctx, '申请改期', c.id)
    return reference(c)
  },
  approve: (ctx, b, id) => decide(ctx, id, b.expectedVersion, 'APPROVED', b.comment),
  reject: (ctx, b, id) => decide(ctx, id, b.expectedVersion, 'REJECTED', b.comment),
  coordinate: (ctx, b, id) => decide(ctx, id, b.expectedVersion, 'PROCESSING', b.comment),
  cancelChange: (ctx, b, id) => decide(ctx, id, b.expectedVersion, 'CANCELLED', '患者撤销改期'),
  contacts(ctx, q) {
    return paginate(
      ctx.db.contacts.filter((c) => {
        const t = requireRow(ctx.db.tasks, c.taskId)
        return (
          roundAllowed(ctx, requireRow(ctx.db.rounds, t.roundId)) &&
          filters(q, { ...c, roundId: t.roundId }, c.kind) &&
          matches(q, c.content, c.author)
        )
      }),
      q,
    )
  },
  contact(ctx, { expectedVersion, ...b }) {
    const { db, me } = ctx,
      t = accessTask(ctx, b.taskId, true)
    checkVersion(t, expectedVersion)
    activeTask(t)
    const c = insert(db.contacts, { ...record(), ...b, patientId: t.patientId, author: me.name })
    const title = { PHONE: '电话回访', REMINDER: '护士提醒', VISIT: '到院回访', EXCEPTION: '提交异常' }[
      b.kind
    ]
    if (b.kind === 'REMINDER')
      toPatient(db, t.patientId, title, b.content, '/patient/followups/' + t.roundId)
    if (b.kind === 'EXCEPTION')
      notify(
        db,
        requireRow(db.patients, t.patientId).doctorId,
        'DOCTOR',
        title,
        b.content,
        '/doctor/followups/' + t.roundId,
      )
    event(ctx, t.roundId, title, b.content, b.kind === 'REMINDER')
    touch(t)
    log(ctx, title, t.id)
    return reference(c)
  },
  feedback(ctx, q) {
    can(ctx, ctx.me.role === 'PATIENT' ? 'patient.self' : 'feedback.manage')
    return paginate(
      ctx.db.feedback
        .filter(
          (f) =>
            myFeedback(ctx, f) &&
            filters(q, { ...f, roundId: requireRow(ctx.db.tasks, f.taskId).roundId }) &&
            matches(q, f.patientName, f.content),
        )
        .map((f) =>
          ctx.me.role === 'PATIENT' ? { ...f, replies: f.replies.filter((r) => !r.internal) } : f,
        ),
      q,
    )
  },
  addFeedback(ctx, b) {
    const { db, me } = ctx,
      t = accessTask(ctx, b.taskId)
    allow(me.patientId === t.patientId)
    const p = requireRow(db.patients, t.patientId)
    const f = insert(db.feedback, {
      ...record(),
      ...b,
      patientId: t.patientId,
      patientName: p.name,
      status: 'OPEN',
      replies: [],
    })
    if (t.ownerId)
      notify(db, t.ownerId, 'NURSE', '收到患者反馈', p.name + ' · ' + b.content, '/nurse/feedback')
    else
      notify(
        db,
        p.doctorId,
        'DOCTOR',
        '收到患者反馈',
        p.name + ' · ' + b.content,
        '/doctor/patients/' + p.id + '?tab=feedback',
      )
    log(ctx, '联系医护', f.id)
    return reference(f)
  },
  reply(ctx, b, id) {
    const { db, me } = ctx,
      f = requireRow(db.feedback, id)
    allow(myFeedback(ctx, f))
    checkVersion(f, b.expectedVersion)
    ensure(f.status !== 'RESOLVED', '反馈已解决')
    if (b.dispute) f.dispute = b.dispute
    if (b.resolve && f.dispute) allow(me.role === 'DOCTOR')
    if (f.status === 'ESCALATED') allow(me.role === 'DOCTOR')
    f.replies.push({ at: now(), content: b.content, author: me.name })
    f.status = b.resolve ? 'RESOLVED' : f.dispute || f.status === 'ESCALATED' ? 'ESCALATED' : 'REPLIED'
    touch(f)
    toPatient(db, f.patientId, '医护回复', me.name + '：' + b.content, '/patient/feedback')
    log(ctx, '回复患者', id)
    return reference(f)
  },
  escalate(ctx, b, id) {
    const { db, me } = ctx,
      f = requireRow(db.feedback, id)
    allow(myFeedback(ctx, f))
    checkVersion(f, b.expectedVersion)
    ensure(f.status === 'OPEN' || f.status === 'REPLIED', '反馈已处理')
    if (b.dispute) f.dispute = b.dispute
    f.status = 'ESCALATED'
    f.replies.push({ at: now(), content: b.comment, author: me.name, internal: true })
    touch(f)
    const p = requireRow(db.patients, f.patientId)
    notify(
      db,
      p.doctorId,
      'DOCTOR',
      '反馈待医生处理',
      f.content,
      '/doctor/patients/' + p.id + '?tab=feedback',
    )
    log(ctx, '转交患者反馈', id)
    return reference(f)
  },
}
