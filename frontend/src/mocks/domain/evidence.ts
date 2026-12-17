import type { Report, Round } from '@/contracts/clinical'
import {
  checkVersion,
  ensure,
  find,
  insert,
  record,
  reference,
  requireRow,
  touch,
  valid,
} from '../repositories/schema'
import { accessRound, can, event, log, notify, toPatient, type Context, type Handlers } from './context'
import { activePlan, currentTask, reportInRound } from './views'
import { activeTask, auditReview } from './followups'
import { currentEvidence, invalidateVersion } from './inference'

// A reviewed version may be evidence for several targets. Each association has its own
// medical decision and never borrows the other target's completion or responsibility.
export const linkEvidence: Handlers<'linkEvidence'>['linkEvidence'] = (ctx, b, id) => {
  const { db, me } = ctx,
    r = accessRound(ctx, id),
    t = currentTask(db, id)
  can(ctx, 'report.read')
  checkVersion(r, b.expectedVersion)
  ensure(r.status === 'OPEN' && t, '请先登记本轮任务')
  activeTask(t)
  const v = requireRow(db.reportVersions, b.reportVersionId)
  valid(v.patientId === r.patientId, '只可关联同一档案的证据')
  const d = requireRow(db.reports, v.reportId)
  const original = d.roundId ? accessRound(ctx, d.roundId) : null
  valid(
    original && original.targetId !== r.targetId && d.exam === activePlan(db, id).exam,
    '请选择同一检查项目中另一目标的复查报告',
  )
  ensure(
    d.currentVersionId === v.id &&
      d.status === 'VERIFIED' &&
      currentEvidence(db, original.id).some((x) => x.id === d.id),
    '报告已被更正、补充或尚未核验',
    'INVALID_EVIDENCE',
  )
  ensure(!reportInRound(db, d, id), '该版本已关联本轮')
  const link = insert(db.reportLinks, {
    ...record(),
    reportId: d.id,
    reportVersionId: v.id,
    patientId: r.patientId,
    targetId: r.targetId,
    roundId: r.id,
    doctorId: me.id,
    comment: b.comment,
    status: 'ACTIVE',
  })
  auditReview(ctx, r, 'LINK_EVIDENCE', b.comment, [v.id])
  touch(r)
  touch(t)
  event(ctx, r.id, '医生核实跨目标报告', d.code + ' · ' + b.comment)
  notify(
    db,
    t.ownerId,
    'NURSE',
    '新增已核对的共用报告',
    d.code + ' · 请核对本轮材料并提交审核。',
    '/nurse/tasks/' + r.id,
  )
  log(ctx, '关联另一随访对象的报告', link.id, 'CLINICAL', b.comment)
  return reference(link)
}

// Retain the original signed review, but suspend its public result. After completion the
// previous duty interval has ended, so a nurse must sign again before handling new material.
function reopen(ctx: Context, r: Round, oldVersionId: string, reason: string) {
  const { db } = ctx,
    t = currentTask(db, r.id)
  if (!t || r.status === 'CANCELLED') return
  const completed = r.status === 'COMPLETED'
  if (completed) {
    const last = db.reviews.find((x) => x.roundId === r.id && x.decision === 'CONFIRM_COMPLETE')
    if (!last?.evidenceIds.includes(oldVersionId)) return
    r.resultUnderReview = true
    r.result = ''
    r.completedAt = null
    r.status = 'OPEN'
    const former = find(db.users, t.ownerId)
    const assignable =
      former?.enabled && former.roles.includes('NURSE') && former.departmentId === t.departmentId
    t.assignedId = assignable ? former.id : null
    t.ownerId = null
    t.acceptedAt = null
    t.status = t.assignedId ? 'PENDING_ACCEPTANCE' : 'PENDING_ASSIGNMENT'
    if (t.assignedId) {
      insert(db.assignments, {
        ...record(),
        taskId: t.id,
        nurseId: t.assignedId,
        actorId: ctx.me.id,
        kind: 'ASSIGN',
        handoverId: null,
      })
      notify(db, t.assignedId, 'NURSE', '结案依据更正，任务待重新签收', reason, '/nurse/tasks/' + r.id)
    }
    toPatient(
      db,
      r.patientId,
      '报告已更正，原结果待重新审核',
      '请以最新审核结果为准。',
      '/patient/followups/' + r.id,
    )
    event(ctx, r.id, '原结论暂停使用', '依据已更正，等待重新审核。', true)
  } else if (t.status === 'PENDING_REVIEW') t.status = 'IN_PROGRESS'
  if (!completed) notify(db, t.ownerId, 'NURSE', '报告依据已更新，请核对', reason, '/nurse/tasks/' + r.id)
  notify(
    db,
    requireRow(db.patients, r.patientId).doctorId,
    'DOCTOR',
    '报告依据已更正，请重新核实',
    reason,
    '/doctor/followups/' + r.id,
  )
  touch(r)
  touch(t)
}
export function supersedeEvidence(
  ctx: Context,
  d: Report,
  previousId: string,
  reason: string,
  correction: boolean,
) {
  const { db } = ctx
  invalidateVersion(db, previousId)
  // A correction cannot silently redirect an outstanding request to a different version.
  for (const req of db.requests.filter(
    (x) =>
      x.reportVersionId === previousId && x.status === 'OPEN' && (correction || x.roundId !== d.roundId),
  )) {
    req.status = 'SUPERSEDED'
    touch(req)
    event(ctx, req.roundId, '原补证要求已失效', '关联报告版本已变化，等待医护重新核对。', true)
    toPatient(
      db,
      d.patientId,
      '原补证要求已失效',
      '原报告已更新，请等待医护重新核对。',
      '/patient/followups/' + req.roundId,
    )
  }
  for (const link of db.reportLinks.filter(
    (l) => l.reportVersionId === previousId && l.status === 'ACTIVE',
  )) {
    link.status = 'STALE'
    touch(link)
    const r = requireRow(db.rounds, link.roundId)
    reopen(ctx, r, previousId, reason)
    event(ctx, r.id, '共用报告已失效', d.code + ' · 请重新核实报告版本')
  }
  if (correction && d.roundId) {
    const r = requireRow(db.rounds, d.roundId)
    if (['SUPPLEMENT', 'RECHECK'].includes(d.kind)) {
      d.status = 'PENDING_CHECK'
      reopen(ctx, r, previousId, reason)
    } else touch(r)
    event(ctx, r.id, '报告更正', reason)
  }
}
