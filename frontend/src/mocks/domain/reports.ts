import { calendarDay } from '@/utils/period'
import type { Report, ReportView, Round, Task } from '@/contracts/clinical'
import type { ReportDetail } from '@/contracts/audit'
import type { Query } from '@/contracts/base'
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
  patientAllowed,
  roundAllowed,
  toPatient,
  type Context,
  type Handlers,
} from './context'
import { activeTask, auditReview, makePlan, makeTask, pendingFinding } from './followups'
import {
  activePlan,
  currentTask,
  documentRounds,
  reportAllowed,
  reportView,
  roundSummary,
  sourceVersions,
} from './views'
import { currentEvidence, deniesAssessment, matchesTarget, resolveFindings } from './inference'
import { pendingChange } from './coordination'
import { linkEvidence, supersedeEvidence } from './evidence'
import { checkFiles } from './cases'

function visibleReport(ctx: Context, d: Report, roundId?: string) {
  const rounds = documentRounds(ctx.db, d).filter((r) => roundAllowed(ctx, r))
  const selected =
    rounds.find((r) => r.id === roundId) ?? rounds.find((r) => r.id === d.roundId) ?? rounds[0]
  return reportView(ctx.db, d, selected?.id ?? null)
}

function reportReview(ctx: Context, d: Report, view: ReportDetail) {
  const { db, me } = ctx
  allow(me.role === 'DOCTOR')
  const versionId = view.current.id
  if (view.supplementsVersionId) {
    view.parentSource = sourceVersions(ctx, d.patientId, new Set([view.supplementsVersionId]))[0]
  }
  if (me.permissions.includes('followup.read')) {
    const rounds = new Set(db.plans.filter((p) => p.sourceVersionId === versionId).map((p) => p.roundId))
    view.sourceRounds = db.rounds
      .filter((r) => r.patientId === d.patientId && rounds.has(r.id) && roundAllowed(ctx, r))
      .map((r) => ({
        ...roundSummary(db, r),
        currentSource: activePlan(db, r.id).sourceVersionId === versionId,
      }))
  }
  if (me.permissions.includes('audit.read') && ['ORIGINAL', 'CONSULT'].includes(d.kind)) {
    const extraction = db.findings
      .filter(
        (f) => f.patientId === d.patientId && f.status !== 'STALE' && f.versionIds.includes(versionId),
      )
      .flatMap((f) => db.analyses[f.id]?.extractions ?? [])
      .find((x) => x.documentId === d.id && x.versionId === versionId)
    const facts =
      d.status === 'VERIFIED' ? (extraction?.facts.filter((f) => f.kind === 'SCHEDULE') ?? []) : []
    const ids = new Set(facts.flatMap((f) => f.evidenceIds))
    view.scheduleReview = {
      versionId,
      state: d.status === 'STALE' ? 'STALE' : facts.length ? 'CHECKED' : 'MANUAL',
      facts,
      evidence: db.evidence.filter((e) => e.documentVersionId === versionId && ids.has(e.id)),
    }
  }
}
function reportList(ctx: Context, q: Query) {
  const { db } = ctx
  const rows = db.reports
    .filter((r) => reportAllowed(ctx, r))
    .map((r) => visibleReport(ctx, r, q.roundId))
    .filter(
      (r) => filters(q, r, r.kind, r.examDate) && matches(q, r.code, r.exam, r.hospital, r.patient.name),
    )
  if (ctx.me.role === 'NURSE') {
    const pending = (r: ReportView) =>
      Number(!r.shared && r.ownerId === ctx.me.id && ['SUBMITTED', 'PENDING_CHECK'].includes(r.status))
    rows.sort(
      (a, b) =>
        pending(b) - pending(a) || Date.parse(b.current.receivedAt) - Date.parse(a.current.receivedAt),
    )
  }
  return paginate(rows, q)
}
function checkMaterial(ctx: Context, id: string, version: number) {
  const { db } = ctx,
    d = requireRow(db.reports, id)
  allow(reportAllowed(ctx, d))
  const t = d.roundId && currentTask(db, d.roundId)
  allow(t && ctx.me.id === t.ownerId)
  activeTask(t)
  checkVersion(d, version)
  ensure(
    ['SUBMITTED', 'PENDING_CHECK'].includes(d.status) && ['SUPPLEMENT', 'RECHECK'].includes(d.kind),
    '材料已处理',
  )
  return { d, t }
}
function requestMore(ctx: Context, t: Task, reason: string, report: Report | null) {
  const { db } = ctx
  const r = requireRow(db.rounds, t.roundId)
  ensure(['IN_PROGRESS', 'PENDING_REVIEW'].includes(t.status) && r.status === 'OPEN', '当前状态不支持补证')
  ensure(!db.requests.some((req) => req.roundId === r.id && req.status === 'OPEN'), '已有未响应的补证要求')
  const request = insert(db.requests, {
    ...record(),
    author: ctx.me.name,
    roundId: r.id,
    reason,
    reportVersionId: report?.currentVersionId ?? null,
    status: 'OPEN',
  })
  // A clinical request is local to the round. It cannot undo a completed material check for another target.
  if (report?.roundId === r.id && report.status !== 'VERIFIED') {
    report.status = 'NEEDS_SUPPLEMENT'
    report.checkNote = reason
    touch(report)
  }
  t.status = 'IN_PROGRESS'
  touch(t)
  touch(r)
  event(ctx, r.id, '要求补充材料', reason, true)
  toPatient(db, t.patientId, '请补充报告材料', reason, '/patient/followups/' + r.id)
  if (ctx.me.role === 'DOCTOR')
    notify(db, t.ownerId, 'NURSE', '医生要求补证', reason, '/nurse/tasks/' + r.id)
  log(ctx, '要求补证', r.id, 'CLINICAL', reason)
  return reference(request)
}
export function latestVerified(db: DB, r: Round, ids: string[]) {
  const reports = currentEvidence(db, r.id)
  ensure(
    ids.length > 0 &&
      new Set(ids).size === ids.length &&
      reports.length === ids.length &&
      reports.every((d) => ids.includes(d.currentVersionId) && d.status === 'VERIFIED'),
    '请核对全部最新有效的已核验报告，旧版本或待补材料不能作为结案依据',
    'INVALID_EVIDENCE',
  )
  return reports.map((d) => requireRow(db.reportVersions, d.currentVersionId))
}
function medicalEvidence(db: DB, r: Round, ids: string[]) {
  const versions = latestVerified(db, r, ids)
  const target = requireRow(db.targets, r.targetId)
  ensure(
    !versions.some((v) => deniesAssessment(v, target.label)),
    '原句不能支持本轮目标评价，请要求补证',
    'TARGET_NOT_VERIFIED',
  )
  return versions
}
export const reportHandlers: Handlers<
  | 'linkEvidence'
  | 'reports'
  | 'report'
  | 'documents'
  | 'documentVersions'
  | 'correctReport'
  | 'submitReport'
  | 'verify'
  | 'returnReport'
  | 'submitReview'
  | 'recommendations'
  | 'supplement'
  | 'confirmTarget'
  | 'complete'
  | 'next'
> = {
  linkEvidence,
  reports: reportList,
  documents: reportList,
  report(ctx, query, id) {
    const d = requireRow(ctx.db.reports, id)
    allow(reportAllowed(ctx, d))
    const view = visibleReport(ctx, d)
    if (query.includeReview) reportReview(ctx, d, view)
    return view
  },
  documentVersions(ctx, _, id) {
    allow(reportAllowed(ctx, requireRow(ctx.db.reports, id)))
    return ctx.db.reportVersions.filter((v) => v.reportId === id)
  },
  correctReport(ctx, b, id) {
    const { db } = ctx,
      d = requireRow(db.reports, id)
    doctorPatient(ctx, d.patientId)
    checkVersion(d, b.expectedVersion)
    const previous = requireRow(db.reportVersions, d.currentVersionId)
    valid(
      b.targetIds.every((t) => requireRow(db.targets, t).patientId === d.patientId),
      '对象档案不匹配',
    )
    const v = insert(db.reportVersions, {
      ...previous,
      ...record(),
      version: previous.version + 1,
      previousVersionId: previous.id,
      content: b.content,
      targetIds: b.targetIds,
      signedAt: now(),
      receivedAt: now(),
    })
    supersedeEvidence(ctx, d, previous.id, b.reason, true)
    const relation = db.supplements.find((s) => s.supplementVersionId === previous.id)
    if (relation)
      insert(db.supplements, {
        ...record(),
        parentVersionId: relation.parentVersionId,
        supplementVersionId: v.id,
      })
    d.currentVersionId = v.id
    d.checkNote = b.reason
    touch(d)
    log(ctx, '更正医学报告', id, 'CLINICAL', b.reason)
    return reference(d)
  },
  submitReport(ctx, b) {
    const { db, me } = ctx,
      t = accessTask(ctx, b.taskId, me.role === 'NURSE')
    can(ctx, me.role === 'PATIENT' ? 'patient.self' : 'report.verifyMaterials')
    activeTask(t)
    checkVersion(t, b.expectedVersion)
    checkFiles(ctx, b.fileIds)
    const r = requireRow(db.rounds, t.roundId),
      plan = activePlan(db, r.id)
    const parent = b.supplementsVersionId
    const request = db.requests.find((x) => x.roundId === r.id && x.status === 'OPEN')
    valid(
      !request?.reportVersionId || request.reportVersionId === parent,
      '本次补证需关联医护人员指定的报告版本',
    )
    valid(!b.signedAt || calendarDay(b.signedAt) >= b.examDate, '报告签发时间不能早于检查日期')
    if (parent) {
      const old = currentEvidence(db, r.id).find((d) => d.currentVersionId === parent)
      valid(old && old.patientId === r.patientId, '原报告已失效或与当前轮次不匹配')
      valid(
        b.examDate === old.examDate && b.hospital === old.hospital,
        '补充材料须沿用原检查日期和医院，补充报告的签发时间请单独填写',
      )
      if (old.roundId === r.id) supersedeEvidence(ctx, old, parent, '已收到补充报告，请核实证据', false)
    }
    const version = record()
    const kind = parent ? 'SUPPLEMENT' : 'RECHECK'
    const count = db.reports.filter((d) => d.roundId === r.id && d.kind === kind).length
    const code = parent ? 'S' + (count + 1) : 'R' + (count + 2)
    const d = insert(db.reports, {
      ...record(),
      code,
      patientId: t.patientId,
      kind,
      roundId: r.id,
      hospital: b.hospital,
      exam: plan.exam,
      examDate: b.examDate,
      currentVersionId: version.id,
      status: 'SUBMITTED',
      source: me.role === 'PATIENT' ? 'PATIENT' : 'HOSPITAL',
      checkNote: '',
    })
    insert(db.reportVersions, {
      ...version,
      reportId: d.id,
      patientId: t.patientId,
      content: b.content,
      signedAt: b.signedAt ?? null,
      receivedAt: now(),
      fileIds: b.fileIds,
      targetIds: [],
      conclusion: 'UNSPECIFIED',
      previousVersionId: null,
    })
    if (parent)
      insert(db.supplements, { ...record(), parentVersionId: parent, supplementVersionId: version.id })
    for (const f of db.findings.filter(
      (x) =>
        x.roundId === r.id &&
        x.kind === 'INSUFFICIENT' &&
        ['PENDING_REVIEW', 'CONFIRMED'].includes(x.status),
    )) {
      f.status = 'STALE'
      touch(f)
    }
    for (const req of db.requests.filter((x) => x.roundId === r.id && x.status === 'OPEN')) {
      req.status = 'SUBMITTED'
      touch(req)
    }
    touch(t)
    touch(r)
    event(ctx, r.id, parent ? '提交补充报告' : '提交报告', d.hospital + ' · ' + d.examDate, true)
    notify(
      db,
      t.ownerId,
      'NURSE',
      '新报告待核对',
      me.name + ' 提交了' + d.exam + '材料。',
      '/nurse/reports/' + d.id,
    )
    log(ctx, '提交报告材料', d.id)
    return reference(d)
  },
  verify(ctx, b, id) {
    const { d, t } = checkMaterial(ctx, id, b.expectedVersion)
    d.status = 'VERIFIED'
    d.checkNote = b.comment
    touch(d)
    touch(t)
    event(ctx, t.roundId, '材料核对通过', d.code, true)
    log(ctx, '核对报告材料', id)
    return reference(d)
  },
  returnReport(ctx, b, id) {
    const { d, t } = checkMaterial(ctx, id, b.expectedVersion)
    return requestMore(ctx, t, b.reason, d)
  },
  submitReview(ctx, b, id) {
    const { db } = ctx,
      t = accessTask(ctx, id, true)
    checkVersion(t, b.expectedVersion)
    activeTask(t)
    ensure(!db.handovers.some((h) => h.taskId === id && h.status === 'PENDING'), '请先完成或撤销交接')
    ensure(!pendingChange(db, t), '请先处理未完成的改期申请')
    const r = requireRow(db.rounds, t.roundId)
    latestVerified(db, r, b.reportVersionIds)
    ensure(!db.requests.some((x) => x.roundId === r.id && x.status === 'OPEN'), '患者仍需补充材料')
    t.status = 'PENDING_REVIEW'
    touch(t)
    touch(r)
    event(ctx, r.id, '提交医生审核', b.comment, true)
    notify(
      db,
      requireRow(db.patients, t.patientId).doctorId,
      'DOCTOR',
      '报告待审核',
      b.comment,
      '/doctor/followups/' + r.id,
    )
    log(ctx, '提交医生审核', id)
    return reference(t)
  },
  recommendations(ctx, q) {
    return paginate(
      ctx.db.recommendations.filter(
        (x) => patientAllowed(ctx, requireRow(ctx.db.patients, x.patientId)) && filters(q, x),
      ),
      q,
    )
  },
  supplement(ctx, b, id) {
    const { db } = ctx,
      r = accessRound(ctx, id),
      t = currentTask(db, id)
    checkVersion(r, b.expectedVersion)
    ensure(t, '请先登记任务')
    const d = b.reportVersionId
      ? currentEvidence(db, id).find((x) => x.currentVersionId === b.reportVersionId)
      : null
    valid(!b.reportVersionId || d, '请选择本轮最新的复查报告版本')
    if (b.findingId) {
      can(ctx, 'audit.review')
      const f = pendingFinding(ctx, b.findingId)
      valid(f.roundId === r.id && f.kind === 'INSUFFICIENT', '该核查事项与本轮不匹配')
      f.status = 'CONFIRMED'
      f.note = b.reason
      touch(f)
    }
    auditReview(ctx, r, 'REQUEST_SUPPLEMENT', b.reason, d ? [d.currentVersionId] : [])
    return requestMore(ctx, t, b.reason, d ?? null)
  },
  confirmTarget(ctx, b, id) {
    const { db } = ctx,
      r = accessRound(ctx, id)
    checkVersion(r, b.expectedVersion)
    ensure(r.status === 'OPEN' && currentTask(db, id)?.status === 'PENDING_REVIEW', '请先由护士提交审核')
    medicalEvidence(db, r, b.evidenceIds)
    auditReview(ctx, r, 'CONFIRM_TARGET', b.comment, b.evidenceIds)
    event(ctx, id, '人工核实随访对象', b.comment)
    log(ctx, '核实目标关联', id)
    return reference(touch(r))
  },
  complete(ctx, b, id) {
    const { db } = ctx,
      r = accessRound(ctx, id),
      t = currentTask(db, id)
    checkVersion(r, b.expectedVersion)
    ensure(
      r.status === 'OPEN' && t && t.status === 'PENDING_REVIEW' && t.planId === activePlan(db, id).id,
      '任务尚未提交医生审核或已结束',
    )
    ensure(!db.requests.some((x) => x.roundId === id && x.status === 'OPEN'), '补证要求尚未完成')
    const versions = medicalEvidence(db, r, b.evidenceIds)
    const human = db.reviews.some(
      (x) =>
        x.roundId === id &&
        x.decision === 'CONFIRM_TARGET' &&
        versions.every((v) => x.evidenceIds.includes(v.id)),
    )
    ensure(
      human || versions.every((v) => matchesTarget(db, r, v)),
      '最新证据未充分评价原随访对象，请补证或完成人工核实',
      'TARGET_NOT_VERIFIED',
    )
    auditReview(ctx, r, b.decision, b.comment, b.evidenceIds)
    const at = now()
    r.status = 'COMPLETED'
    r.resultUnderReview = false
    r.completedAt = at
    r.result = b.comment
    touch(r)
    t.status = 'COMPLETED'
    touch(t)
    for (const req of db.requests.filter((x) => x.roundId === id && x.status === 'SUBMITTED')) {
      req.status = 'RESOLVED'
      touch(req)
    }
    for (const a of db.appointments.filter((a) => a.roundId === id && a.status === 'BOOKED')) {
      a.status = 'FULFILLED'
      touch(a)
    }
    for (const resp of db.responsibilities.filter((x) => x.taskId === t.id && !x.validTo)) {
      resp.validTo = at
      touch(resp)
    }
    resolveFindings(db, id, 'INSUFFICIENT')
    event(ctx, id, '本轮完成', b.comment, true)
    toPatient(db, r.patientId, '本轮随访已完成', b.comment, '/patient/followups/' + id)
    notify(db, t.ownerId, 'NURSE', '医生已完成审核', b.comment, '/nurse/tasks/' + id)
    log(ctx, '确认本轮完成并发布结果', id)
    return reference(r)
  },
  next(ctx, b, id) {
    const { db } = ctx,
      rec = requireRow(db.recommendations, id)
    doctorPatient(ctx, rec.patientId)
    checkVersion(rec, b.expectedVersion)
    ensure(rec.status === 'PENDING_REVIEW' && rec.roundId, '建议已处理或失效')
    const prev = accessRound(ctx, rec.roundId)
    ensure(
      db.reports.some((d) => d.currentVersionId === rec.sourceVersionId && d.status === 'VERIFIED'),
      '请先核实最新文档',
    )
    if (b.decision === 'APPROVE_NEXT') {
      can(ctx, 'followup.plan')
      can(ctx, 'followup.register')
      ensure(prev.status === 'COMPLETED', '请先完成当前轮次')
      const next = makePlan(ctx, {
        patientId: rec.patientId,
        targetId: rec.targetId,
        targetLabel: requireRow(db.targets, rec.targetId).label,
        exam: rec.exam,
        period: b.period,
        requirements: b.comment,
        caseId: null,
        sourceVersionId: rec.sourceVersionId,
      })
      makeTask(ctx, next, b.comment)
      rec.nextRoundId = next.id
      rec.status = 'CONFIRMED'
      rec.period = b.period
    } else rec.status = 'DISMISSED'
    touch(rec)
    auditReview(ctx, prev, b.decision, b.comment, [rec.sourceVersionId])
    for (const f of db.findings.filter(
      (x) => x.recommendationId === rec.id && x.status === 'PENDING_REVIEW',
    )) {
      f.status = rec.status === 'CONFIRMED' ? 'RESOLVED' : 'DISMISSED'
      f.note = b.comment
      touch(f)
    }
    log(ctx, '审核下一轮建议', id, 'CLINICAL', b.comment)
    return reference(rec)
  },
}
