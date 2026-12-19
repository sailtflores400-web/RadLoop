import type { PlanInput, Round, Task } from '@/contracts/clinical'
import type { Period } from '@/contracts/base'
import { within, periodText } from '@/utils/period'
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
  type Row,
} from '../repositories/schema'
import {
  accessRound,
  accessTask,
  can,
  doctorPatient,
  event,
  filters,
  log,
  matches,
  notify,
  paginate,
  roundAllowed,
  toPatient,
  validNurse,
  type Context,
  type Handlers,
} from './context'
import { activePlan, currentTask, roundDetail, roundView, taskView } from './views'
import { attachStandaloneFinding, resolveFindings, syncMissing } from './inference'

export function activeTask(t: Task) {
  ensure(t.status === 'IN_PROGRESS', '仅执行中的任务可操作')
}
export function auditReview(
  ctx: Context,
  r: Round,
  decision: Row<'reviews'>['decision'],
  comment: string,
  evidenceIds: string[] = [],
) {
  insert(ctx.db.reviews, {
    ...record(),
    doctorId: ctx.me.id,
    roundId: r.id,
    decision,
    comment,
    evidenceIds,
  })
}
export function makePlan(ctx: Context, b: PlanInput) {
  const { db, me } = ctx,
    p = doctorPatient(ctx, b.patientId)
  if (b.caseId) {
    const c = requireRow(db.cases, b.caseId)
    valid(c.patientId === p.id && c.status === 'PUBLISHED', '请关联同患者已发布的病例单')
  }
  if (b.sourceVersionId) {
    can(ctx, 'report.read')
    const v = requireRow(db.reportVersions, b.sourceVersionId)
    valid(
      v.patientId === p.id && requireRow(db.reports, v.reportId).currentVersionId === v.id,
      '文档版本已失效或不属于当前患者',
    )
  }
  const target = b.targetId
    ? requireRow(db.targets, b.targetId)
    : insert(db.targets, {
        ...record(),
        patientId: p.id,
        label: b.targetLabel,
        identifier: 'T-' + Date.now(),
        description: b.requirements,
      })
  valid(target.patientId === p.id, '目标与当前患者不匹配')
  const previous = db.rounds.filter((r) => r.targetId === target.id)
  ensure(!previous.some((r) => r.status === 'OPEN'), '该对象仍有未完成的轮次，请在原轮次中变更计划')
  const round = insert(db.rounds, {
    ...record(),
    patientId: p.id,
    targetId: target.id,
    caseId: b.caseId,
    status: 'OPEN',
    sequence: previous.length + 1,
    resultUnderReview: false,
    result: '',
    completedAt: null,
  })
  insert(db.plans, {
    ...record(),
    roundId: round.id,
    doctorId: me.id,
    status: 'ACTIVE',
    exam: b.exam,
    period: b.period,
    requirements: b.requirements,
    previousId: null,
    sourceVersionId: b.sourceVersionId,
  })
  if (b.sourceVersionId) {
    const v = requireRow(db.reportVersions, b.sourceVersionId),
      doc = requireRow(db.reports, v.reportId)
    if (!doc.roundId) {
      doc.roundId = round.id
      touch(doc)
      attachStandaloneFinding(db, round, b.sourceVersionId)
    }
  }
  auditReview(ctx, round, 'CONFIRM_PLAN', b.requirements, b.sourceVersionId ? [b.sourceVersionId] : [])
  event(ctx, round.id, '医生发布计划', periodText(b.period) + ' · ' + b.exam, true)
  toPatient(
    db,
    p.id,
    '医生已确认复查计划',
    periodText(b.period) + ' · ' + b.exam,
    '/patient/followups/' + round.id,
  )
  log(ctx, '确认随访计划', round.id)
  return round
}
export function changePlan(
  ctx: Context,
  r: Round,
  period: Period,
  requirements: string,
  comment: string,
  sourceVersionId: string | null,
) {
  const { db, me } = ctx
  can(ctx, 'followup.plan')
  ensure(r.status === 'OPEN', '已结束轮次不能变更')
  const prev = activePlan(db, r.id)
  if (sourceVersionId) {
    can(ctx, 'report.read')
    const v = requireRow(db.reportVersions, sourceVersionId),
      doc = requireRow(db.reports, v.reportId)
    valid(v.patientId === r.patientId && doc.currentVersionId === v.id, '依据版本不匹配')
  }
  prev.status = 'SUPERSEDED'
  touch(prev)
  const plan = insert(db.plans, {
    ...record(),
    roundId: r.id,
    doctorId: me.id,
    exam: prev.exam,
    period,
    requirements,
    status: 'ACTIVE',
    sourceVersionId,
    previousId: prev.id,
  })
  const task = currentTask(db, r.id)
  if (task) {
    task.planId = plan.id
    touch(task)
    for (const c of db.changes.filter((c) => c.taskId === task.id && c.status === 'PENDING')) {
      c.needsDoctor = !within(period, c.desiredDate)
      touch(c)
    }
    notify(db, task.ownerId, 'NURSE', '医疗计划已更新', comment, '/nurse/tasks/' + r.id)
  } else syncMissing(db, r)
  touch(r)
  auditReview(ctx, r, 'CHANGE_PLAN', comment, sourceVersionId ? [sourceVersionId] : [])
  resolveFindings(db, r.id, 'PLAN_CHANGE')
  event(ctx, r.id, '医生变更计划', periodText(period) + ' · ' + comment, true)
  toPatient(
    db,
    r.patientId,
    '复查计划已调整',
    periodText(period) + ' · ' + requirements,
    '/patient/followups/' + r.id,
  )
  log(ctx, '变更有效计划', r.id)
  return plan
}
export function makeTask(ctx: Context, r: Round, comment: string, imported = false) {
  const { db } = ctx,
    p = requireRow(db.patients, r.patientId)
  ensure(r.status === 'OPEN', '本轮已结束')
  ensure(!currentTask(db, r.id), '当前轮次已登记任务', 'TASK_EXISTS')
  const plan = activePlan(db, r.id)
  const appointments = db.appointments.filter(
    (a) => a.roundId === r.id && a.patientId === p.id && a.status === 'BOOKED' && a.exam === plan.exam,
  )
  ensure(appointments.length <= 1, '存在多个预约，请先核实关联关系')
  const t = insert(db.tasks, {
    ...record(),
    roundId: r.id,
    patientId: p.id,
    planId: plan.id,
    departmentId: p.departmentId,
    status: 'PENDING_ASSIGNMENT',
    assignedId: null,
    ownerId: null,
    appointmentId: appointments[0]?.id ?? null,
    acceptedAt: null,
  })
  touch(r)
  resolveFindings(db, r.id, 'MISSING')
  if (!imported) auditReview(ctx, r, 'REGISTER', comment)
  event(ctx, r.id, '登记执行任务', comment)
  for (const uid of requireRow(db.departments, p.departmentId).dutyIds)
    notify(
      db,
      uid,
      'NURSE',
      '科室值守提醒',
      '科室有一项新登记任务等待分派。',
      '/nurse/tasks?queue=1',
      '工作提醒',
    )
  log(ctx, imported ? '导入执行任务' : '登记随访任务', t.id, 'CLINICAL', comment)
  return t
}
export function takeResponsibility(ctx: Context, t: Task, handoverId: string | null) {
  const { db, me } = ctx
  const at = now()
  for (const x of db.responsibilities.filter((x) => x.taskId === t.id && !x.validTo)) {
    x.validTo = at
    touch(x)
  }
  insert(db.responsibilities, {
    ...record(at),
    userId: me.id,
    patientId: t.patientId,
    role: 'NURSE',
    taskId: t.id,
    changedBy: me.id,
    reason: handoverId ? requireRow(db.handovers, handoverId).reason : '任务签收',
    validFrom: at,
    validTo: null,
  })
  insert(db.assignments, {
    ...record(at),
    taskId: t.id,
    actorId: me.id,
    nurseId: me.id,
    kind: handoverId ? 'TRANSFER' : 'ACCEPT',
    handoverId,
  })
  t.ownerId = me.id
  t.assignedId = me.id
  t.acceptedAt = at
  t.status = 'IN_PROGRESS'
  touch(t)
  touch(requireRow(db.rounds, t.roundId))
  const p = requireRow(db.patients, t.patientId)
  notify(
    db,
    p.doctorId,
    'DOCTOR',
    '任务责任已更新',
    me.name + ' 已接手 ' + p.name + ' 的随访任务。',
    '/doctor/followups/' + t.roundId,
  )
  toPatient(
    db,
    p.id,
    '责任护士已确认',
    me.name + ' 将协助您的复查安排。',
    '/patient/followups/' + t.roundId,
  )
}
export function pendingFinding(ctx: Context, id: string, version?: number) {
  const f = requireRow(ctx.db.findings, id)
  doctorPatient(ctx, f.patientId)
  if (version !== undefined) checkVersion(f, version)
  ensure(f.status === 'PENDING_REVIEW', '该核查事项已处置或证据已失效')
  ensure(
    f.versionIds.every((v) => ctx.db.reports.some((d) => d.currentVersionId === v)),
    '原始证据已更正，请重新核查',
  )
  return f
}
export function availableTasks(ctx: Context) {
  return ctx.db.tasks.filter((t) => roundAllowed(ctx, requireRow(ctx.db.rounds, t.roundId)))
}
export const followupHandlers: Handlers<
  | 'rounds'
  | 'round'
  | 'createPlan'
  | 'amendPlan'
  | 'tasks'
  | 'task'
  | 'register'
  | 'assign'
  | 'accept'
  | 'handovers'
  | 'handover'
  | 'acceptHandover'
  | 'rejectHandover'
  | 'cancelHandover'
> = {
  rounds(ctx, q) {
    const rows = ctx.db.rounds
      .filter(
        (r) =>
          roundAllowed(ctx, r) &&
          filters({ ...q, kind: undefined, roundId: undefined }, r) &&
          (!q.roundId || q.roundId === r.id),
      )
      .map((r) => roundView(ctx, r))
    return paginate(
      rows.filter(
        (v) =>
          matches(q, v.patient.name, v.patient.number, v.target.label, v.plan.exam) &&
          (!q.kind ||
            (q.kind === 'UNREGISTERED'
              ? !v.task
              : q.kind === 'OVERDUE'
                ? v.overdue
                : q.kind === 'LIVE'
                  ? v.task && !['CANCELLED', 'COMPLETED'].includes(v.task.status)
                  : q.kind === v.task?.status)),
      ),
      q,
    )
  },
  round: (ctx, _, id) => roundDetail(ctx, accessRound(ctx, id)),
  createPlan(ctx, b) {
    const f = b.findingId ? pendingFinding(ctx, b.findingId, b.expectedVersion) : null
    if (f) {
      can(ctx, 'audit.review')
      valid(
        b.expectedVersion &&
          f.patientId === b.plan.patientId &&
          !f.roundId &&
          f.kind === 'MISSING' &&
          b.plan.sourceVersionId &&
          f.versionIds.includes(b.plan.sourceVersionId),
        '核查事项与新计划不匹配',
      )
    }
    const r = makePlan(ctx, b.plan)
    if (f) ensure(f.roundId === r.id, '报告已由其他轮次关联，请重新核实')
    return reference(r)
  },
  amendPlan(ctx, b, id) {
    const r = accessRound(ctx, id)
    checkVersion(r, b.expectedVersion)
    return reference(changePlan(ctx, r, b.period, b.requirements, b.comment, b.sourceVersionId))
  },
  tasks(ctx, q) {
    const rows = availableTasks(ctx)
      .filter((t) => filters({ ...q, kind: undefined }, t))
      .map((t) => taskView(ctx, t))
    return paginate(
      rows.filter(
        (t) =>
          matches(q, t.patient.name, t.patient.number, t.target.label, t.plan.exam) &&
          (!q.kind ||
            (q.kind === 'SUPPLEMENT' && t.needsSupplement) ||
            (q.kind === 'OVERDUE' && t.overdue) ||
            (q.kind === 'UNCONTACTED' && !t.contacted && t.status === 'IN_PROGRESS') ||
            (q.kind === 'AWAITING_EXAM' && !t.needsSupplement && t.status === 'IN_PROGRESS')),
      ),
      q,
    )
  },
  task(ctx, _, id) {
    return taskView(ctx, accessTask(ctx, id))
  },
  register(ctx, b) {
    const r = accessRound(ctx, b.roundId)
    checkVersion(r, b.expectedVersion)
    ensure(activePlan(ctx.db, r.id).id === b.planId, '医疗计划已更正，请刷新')
    if (b.findingId) {
      can(ctx, 'audit.review')
      const f = pendingFinding(ctx, b.findingId, b.findingVersion)
      valid(b.findingVersion && f.kind === 'MISSING' && f.roundId === r.id, '核查事项不匹配')
    }
    return reference(makeTask(ctx, r, b.comment))
  },
  assign(ctx, b, id) {
    const { db, me } = ctx,
      t = accessTask(ctx, id)
    checkVersion(t, b.expectedVersion)
    ensure(
      !t.ownerId && ['PENDING_ASSIGNMENT', 'PENDING_ACCEPTANCE'].includes(t.status),
      '此任务已签收，请通过护士交接变更责任',
    )
    const u = validNurse(db, b.nurseId, t.departmentId)
    ensure(u.id !== t.assignedId, '已经分派给该护士')
    t.assignedId = u.id
    t.status = 'PENDING_ACCEPTANCE'
    touch(t)
    insert(db.assignments, {
      ...record(),
      taskId: t.id,
      nurseId: u.id,
      actorId: me.id,
      kind: 'ASSIGN',
      handoverId: null,
    })
    notify(
      db,
      u.id,
      'NURSE',
      '新的待签收任务',
      me.name + ' 为您分派了随访任务。',
      '/nurse/tasks/' + t.roundId,
    )
    event(ctx, t.roundId, '分派护士', u.name + ' · 签收前由科室值守队列负责')
    log(ctx, '分派护士', t.id, 'CLINICAL', u.name)
    return reference(t)
  },
  accept(ctx, b, id) {
    const { db, me } = ctx,
      t = requireRow(db.tasks, id)
    validNurse(db, me.id, t.departmentId)
    allow(t.assignedId === me.id)
    checkVersion(t, b.expectedVersion)
    ensure(!t.ownerId && t.status === 'PENDING_ACCEPTANCE', '该任务已经签收', 'TASK_ALREADY_ACCEPTED')
    takeResponsibility(ctx, t, null)
    event(ctx, t.roundId, '任务签收', me.name + ' 已成为责任护士', true)
    log(ctx, '签收随访任务', id)
    return reference(t)
  },
  handovers({ db, me }, q) {
    return paginate(
      db.handovers.filter(
        (h) =>
          (h.fromId === me.id || h.toId === me.id) &&
          filters({ ...q, kind: undefined }, h) &&
          matches(q, h.patientName, h.fromName, h.toName) &&
          (!q.kind ||
            (q.kind === 'IN' && h.toId === me.id && h.status === 'PENDING') ||
            (q.kind === 'OUT' && h.fromId === me.id) ||
            (q.kind === 'DONE' && h.status !== 'PENDING')),
      ),
      q,
    )
  },
  handover(ctx, { expectedVersion, ...b }) {
    const { db, me } = ctx,
      t = accessTask(ctx, b.taskId, true)
    checkVersion(t, expectedVersion)
    activeTask(t)
    ensure(!db.handovers.some((h) => h.taskId === t.id && h.status === 'PENDING'), '仍有待处理的交接')
    valid(b.toId !== me.id, '不能交接给本人')
    const u = validNurse(db, b.toId, t.departmentId)
    const h = insert(db.handovers, {
      ...record(),
      ...b,
      fromId: me.id,
      fromName: me.name,
      toName: u.name,
      patientName: requireRow(db.patients, t.patientId).name,
      status: 'PENDING',
      response: '',
      decidedAt: null,
    })
    touch(t)
    notify(db, u.id, 'NURSE', '待接收交接', me.name + ' 发起了任务交接。', '/nurse/handovers')
    event(ctx, t.roundId, '发起交接', me.name + ' → ' + u.name, false, 'handover.read')
    log(ctx, '发起任务交接', h.id)
    return reference(h)
  },
  acceptHandover: (ctx, b, id) => decideHandover(ctx, id, b.expectedVersion, 'ACCEPTED', '已接收'),
  rejectHandover: (ctx, b, id) => decideHandover(ctx, id, b.expectedVersion, 'REJECTED', b.reason),
  cancelHandover: (ctx, b, id) => decideHandover(ctx, id, b.expectedVersion, 'CANCELLED', '已撤销'),
}
function decideHandover(
  ctx: Context,
  id: string,
  version: number,
  status: 'ACCEPTED' | 'REJECTED' | 'CANCELLED',
  response: string,
) {
  const { db, me } = ctx,
    h = requireRow(db.handovers, id),
    t = requireRow(db.tasks, h.taskId)
  allow(me.id === (status === 'CANCELLED' ? h.fromId : h.toId))
  checkVersion(h, version)
  ensure(h.status === 'PENDING' && t.ownerId === h.fromId, '交接已处理或责任已变动')
  if (status === 'ACCEPTED') {
    activeTask(t)
    validNurse(db, me.id, t.departmentId)
    takeResponsibility(ctx, t, h.id)
  } else touch(t)
  h.status = status
  h.response = response
  h.decidedAt = now()
  touch(h)
  const title = { ACCEPTED: '接受交接', REJECTED: '拒绝交接', CANCELLED: '撤销交接' }[status]
  event(ctx, t.roundId, title, h.fromName + ' → ' + h.toName + ' · ' + response, false, 'handover.read')
  notify(
    db,
    me.id === h.fromId ? h.toId : h.fromId,
    'NURSE',
    title,
    me.name + ' · ' + response,
    '/nurse/handovers',
  )
  log(ctx, title, id)
  return reference(h)
}
export function appointmentMatches(db: DB, t: Task, date: string) {
  return within(activePlan(db, t.roundId).period, date)
}
