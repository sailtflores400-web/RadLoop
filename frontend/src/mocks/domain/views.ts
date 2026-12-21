import type { Patient, PatientRef } from '@/contracts/access'
import type {
  Appointment,
  Report,
  ReportSource,
  Round,
  Task,
  TaskView,
  RoundView,
  RoundDetail,
  ReportView,
  CaseView,
} from '@/contracts/clinical'
import { endOf, today } from '@/utils/period'
import { currentMaterials } from '@/utils/materials'
import { ensure, find, requireRow, type DB, type Row } from '../repositories/schema'
import { patientAllowed, roundAllowed, type Context } from './context'
export function patientRef(p: Patient): PatientRef {
  const { id, name, number, sex, age, doctorId, doctorName, departmentId, departmentName } = p
  return { id, name, number, sex, age, doctorId, doctorName, departmentId, departmentName }
}
export function patientView(db: DB, p: Patient): Patient {
  return {
    ...p,
    nurseNames: [
      ...new Set(
        db.responsibilities
          .filter((x) => x.role === 'NURSE' && !x.validTo && x.patientId === p.id)
          .map((x) => requireRow(db.users, x.userId).name),
      ),
    ],
  }
}
export function activePlan(db: DB, roundId: string) {
  const plan = db.plans.find((p) => p.roundId === roundId && p.status === 'ACTIVE')
  ensure(plan, '本轮没有有效医疗计划', 'NO_ACTIVE_PLAN')
  return plan
}
export function currentTask(db: DB, roundId: string) {
  return db.tasks.find((t) => t.roundId === roundId && t.status !== 'CANCELLED')
}
export function caseAllowed(ctx: Context, row: Row<'cases'>) {
  return (
    patientAllowed(ctx, requireRow(ctx.db.patients, row.patientId)) &&
    (ctx.me.role === 'DOCTOR' || row.status === 'PUBLISHED')
  )
}
export function historyView(db: DB, v: Row<'caseVersions'>) {
  const publication = db.publications.find((x) => x.caseVersionId === v.id) ?? null
  const receipt = db.receipts.find((x) => x.publicationId === publication?.id) ?? null
  return { ...v, publication, receipt }
}
export function caseView(ctx: Context, row: Row<'cases'>): CaseView {
  const { db, me } = ctx
  const current = requireRow(db.caseVersions, row.currentVersionId)
  const { publication, receipt } = historyView(db, current)
  const round = me.permissions.includes('followup.read')
    ? db.rounds.find((r) => r.caseId === row.id && roundAllowed(ctx, r))
    : undefined
  return {
    ...row,
    patient: patientRef(requireRow(db.patients, row.patientId)),
    current,
    publication,
    receipt,
    roundId: round?.id ?? null,
    taskStatus: round ? (currentTask(db, round.id)?.status ?? null) : null,
    files: db.files.filter((f) => current.fileIds.includes(f.id)),
  }
}
export function reportInRound(db: DB, d: Report, roundId: string) {
  return (
    d.roundId === roundId ||
    db.reportLinks.some(
      (link) =>
        link.roundId === roundId && link.status === 'ACTIVE' && link.reportVersionId === d.currentVersionId,
    )
  )
}
export function documentRounds(db: DB, d: Report) {
  return db.rounds.filter((r) => r.patientId === d.patientId && reportInRound(db, d, r.id))
}
export function reportAllowed(ctx: Context, row: Report) {
  const { db, me } = ctx
  if (!patientAllowed(ctx, requireRow(db.patients, row.patientId))) return false
  if (me.role === 'PATIENT') {
    const submitted =
      row.source === 'PATIENT' &&
      !!row.roundId &&
      roundAllowed(ctx, requireRow(db.rounds, row.roundId)) &&
      !requireRow(db.reportVersions, row.currentVersionId).previousVersionId
    const published = db.cases.some(
      (c) =>
        c.patientId === row.patientId &&
        c.status === 'PUBLISHED' &&
        requireRow(db.caseVersions, c.currentVersionId).reportVersionIds.includes(row.currentVersionId),
    )
    return submitted || published
  }
  if (me.role === 'NURSE') return documentRounds(db, row).some((r) => roundAllowed(ctx, r))
  return me.role === 'DOCTOR'
}
export function reportView(ctx: Context, row: Report, roundId = row.roundId): ReportView {
  const { db, me } = ctx
  const current = requireRow(db.reportVersions, row.currentVersionId)
  const round = find(db.rounds, roundId)
  const task = round ? currentTask(db, round.id) : null
  return {
    ...row,
    checkNote: me.role === 'PATIENT' ? '' : row.checkNote,
    roundId,
    shared: row.roundId !== roundId,
    patient: patientRef(requireRow(db.patients, row.patientId)),
    current,
    files: db.files.filter((f) => current.fileIds.includes(f.id)),
    supplementsVersionId:
      db.supplements.find((s) => s.supplementVersionId === current.id)?.parentVersionId ?? null,
    taskId: task?.id ?? null,
    ownerId: task?.ownerId ?? null,
    target:
      find(db.targets, round?.targetId ?? (current.targetIds.length === 1 ? current.targetIds[0] : null)) ??
      null,
  }
}
export function overdue(db: DB, r: Round) {
  return r.status === 'OPEN' && endOf(activePlan(db, r.id).period) < today()
}
export function taskView(ctx: Context, t: Task): TaskView {
  const { db, me } = ctx
  const booked = me.permissions.includes('appointment.read') ? t.appointmentId : null
  const pendingHandover = me.permissions.includes('handover.read')
    ? (db.handovers.find((h) => h.taskId === t.id && h.status === 'PENDING') ?? null)
    : null
  const round = requireRow(db.rounds, t.roundId)
  return {
    ...t,
    patient: patientRef(requireRow(db.patients, t.patientId)),
    target: requireRow(db.targets, round.targetId),
    plan: activePlan(db, t.roundId),
    round,
    appointmentId: booked,
    appointment: find(db.appointments, booked) ?? null,
    ownerName: find(db.users, t.ownerId)?.name ?? null,
    assignedName: find(db.users, t.assignedId)?.name ?? null,
    overdue: overdue(db, round),
    needsSupplement: db.requests.some((x) => x.roundId === round.id && x.status === 'OPEN'),
    pendingHandover,
    contacted: db.contacts.some((c) => c.taskId === t.id),
  }
}
export function roundView(ctx: Context, r: Round): RoundView {
  const { db, me } = ctx
  const t = currentTask(db, r.id)
  let materialReceipt: RoundView['materialReceipt']
  if (me.role === 'PATIENT' && me.permissions.includes('report.read') && roundAllowed(ctx, r)) {
    const active = currentMaterials(
      db.reports
        .filter((d) => d.patientId === r.patientId && reportInRound(db, d, r.id))
        .map((d) => reportView(ctx, d, r.id)),
    )
    materialReceipt = !active.length
      ? 'NONE'
      : active.every((d) => d.status === 'VERIFIED')
        ? 'VERIFIED'
        : 'PENDING_CHECK'
  }
  return {
    ...r,
    ...(materialReceipt && { materialReceipt }),
    patient: patientRef(requireRow(db.patients, r.patientId)),
    target: requireRow(db.targets, r.targetId),
    plan: activePlan(db, r.id),
    task: t ? taskView(ctx, t) : null,
    appointments: me.permissions.includes('appointment.read')
      ? db.appointments.filter((a) => a.roundId === r.id)
      : [],
    overdue: overdue(db, r),
  }
}

export function roundSummary(db: DB, r: Round) {
  const { id, sequence, status, resultUnderReview, targetId, completedAt } = r
  const { label, identifier } = requireRow(db.targets, targetId)
  const plan = activePlan(db, id)
  return {
    id,
    sequence,
    status,
    resultUnderReview,
    targetId,
    label,
    identifier,
    completedAt: resultUnderReview ? null : completedAt,
    period: plan.period,
    exam: plan.exam,
    planStatus: plan.status,
    taskStatus: currentTask(db, id)?.status ?? null,
    examinedAt: null,
  }
}

export function sourceVersions(ctx: Context, patientId: string, ids: Set<string | null>): ReportSource[] {
  const { db, me } = ctx
  if (me.role !== 'DOCTOR' || !me.permissions.includes('report.read')) return []
  return db.reportVersions
    .filter((v) => v.patientId === patientId && ids.has(v.id))
    .flatMap((v) => {
      const d = requireRow(db.reports, v.reportId)
      if (d.patientId !== patientId || !reportAllowed(ctx, d)) return []
      return [
        {
          id: v.id,
          reportId: d.id,
          code: d.code,
          kind: d.kind,
          status: d.status,
          examDate: d.examDate,
          version: v.version,
          currentVersion: requireRow(db.reportVersions, d.currentVersionId).version,
          content: v.content,
        },
      ]
    })
}

export function roundDetail(ctx: Context, r: Round): RoundDetail {
  const { db, me } = ctx,
    isPatient = me.role === 'PATIENT',
    isDoctor = me.role === 'DOCTOR'
  const view: RoundView & Pick<RoundDetail, 'targetRounds' | 'sources'> = roundView(ctx, r)
  const linkedCase = find(db.cases, r.caseId)
  const plans = db.plans.filter((p) => p.roundId === r.id && (!isPatient || p.status === 'ACTIVE'))
  if (isDoctor) {
    view.targetRounds = db.rounds
      .filter((x) => x.patientId === r.patientId && x.targetId === r.targetId && roundAllowed(ctx, x))
      .map((x) => roundSummary(db, x))
      .sort((a, b) => a.sequence - b.sequence)
    if (me.permissions.includes('report.read')) {
      view.sources = sourceVersions(ctx, r.patientId, new Set(plans.map((p) => p.sourceVersionId)))
    }
  }
  return {
    ...view,
    plans,
    requests: db.requests.filter((x) => x.roundId === r.id),
    reports: me.permissions.includes('report.read')
      ? db.reports
          .filter((x) => reportInRound(db, x, r.id) && reportAllowed(ctx, x))
          .map((x) => reportView(ctx, x, r.id))
      : [],
    contacts: isPatient ? [] : db.contacts.filter((c) => c.taskId === view.task?.id),
    changes: me.permissions.includes('appointment.read')
      ? db.changes.filter((c) => c.taskId === view.task?.id).map((c) => visibleChange(ctx, c))
      : [],
    timeline: db.events
      .filter(
        (e) =>
          e.roundId === r.id &&
          (!isPatient || e.public) &&
          (!e.permission || me.permissions.includes(e.permission)),
      )
      .map(({ at, title, description, actor }) => ({ at, title, description, actor }))
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
    recommendations:
      isDoctor && me.permissions.includes('report.medicalReview')
        ? db.recommendations.filter((x) => x.roundId === r.id)
        : [],
    reviews:
      isDoctor && me.permissions.includes('report.read')
        ? db.reviews.filter((x) => x.roundId === r.id)
        : [],
    receipt:
      me.permissions.includes('caseSheet.read') && linkedCase?.status === 'PUBLISHED'
        ? caseView(ctx, linkedCase).receipt
        : null,
  }
}
export function appointmentView(db: DB, a: Appointment) {
  const t = a.roundId ? currentTask(db, a.roundId) : undefined
  return {
    ...a,
    patient: patientRef(requireRow(db.patients, a.patientId)),
    taskId: t?.id ?? null,
    ownerId: t?.ownerId ?? null,
    linked: t?.appointmentId === a.id,
  }
}
function visibleChange({ me }: Context, c: Row<'changes'>) {
  if (me.role !== 'PATIENT') return c
  if (c.status === 'PROCESSING') return { ...c, response: '已提交医生审核' }
  if (c.status === 'PENDING') return { ...c, response: '' }
  return c
}
export function changeView(ctx: Context, c: Row<'changes'>) {
  const { db } = ctx
  return {
    ...visibleChange(ctx, c),
    patient: patientRef(requireRow(db.patients, c.patientId)),
    ownerId: requireRow(db.tasks, c.taskId).ownerId,
    appointment: requireRow(db.appointments, c.appointmentId),
  }
}
