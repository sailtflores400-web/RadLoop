import type { Job, JobInput } from '@/contracts/audit'
import {
  allow,
  checkVersion,
  ensure,
  insert,
  record,
  requireRow,
  touch,
  valid,
  type DB,
} from '../repositories/schema'
import {
  can,
  doctorPatient,
  filters,
  log,
  matches,
  paginate,
  patientAllowed,
  type Context,
  type Handlers,
} from './context'
import { pendingFinding } from './followups'
import { findingDetail } from './inference'
import { documentRounds, patientRef, reportInRound } from './views'
export function visibleFindings(ctx: Context) {
  return ctx.db.findings.filter((f) => patientAllowed(ctx, requireRow(ctx.db.patients, f.patientId)))
}
function jobPermission(ctx: Context, create = false) {
  can(ctx, ctx.me.role === 'ADMIN' ? 'admin.jobs' : create ? 'audit.create' : 'audit.read')
}
function queue(ctx: Context, b: JobInput, doctorId: string, versionIds: string[], retryOf: string | null) {
  ensure(ctx.db.settings.aiEnabled, '智能核查已关闭，人工随访流程仍可正常使用', 'AI_DISABLED')
  const job = insert(ctx.db.jobs, {
    ...record(),
    doctorId,
    scope: b.scope,
    patientId: b.patientId ?? null,
    from: b.from ?? null,
    to: b.to ?? null,
    versionIds,
    processed: 0,
    status: 'QUEUED',
    errors: [],
    finishedAt: null,
    retryOf,
  })
  log(ctx, retryOf ? '重试核查任务' : '创建核查任务', job.id, 'AI')
  return { jobId: job.id }
}
export function summarizeJob(j: Job, admin: boolean) {
  const { versionIds, patientId: _, ...rest } = j
  return {
    ...rest,
    errors: admin ? j.errors.map((e) => (e.includes(' · ') ? e.split(' · ').slice(-1)[0] : e)) : j.errors,
    documentCount: versionIds.length,
  }
}
function accessibleJob(ctx: Context, id: string) {
  const j = requireRow(ctx.db.jobs, id)
  allow(ctx.me.role === 'ADMIN' || j.doctorId === ctx.me.id)
  return j
}
function detail(ctx: Context, id: string) {
  const f = requireRow(ctx.db.findings, id)
  doctorPatient(ctx, f.patientId)
  return findingDetail(ctx, f)
}
function closeFinding(ctx: Context, id: string, version: number, comment: string, dismiss: boolean) {
  const f = pendingFinding(ctx, id, version)
  ensure(dismiss || ['PLAN_CHANGE', 'DATA_GAP'].includes(f.kind), '此事项需要通过相应的医疗命令处置')
  f.status = dismiss ? 'DISMISSED' : 'CONFIRMED'
  f.note = comment
  touch(f)
  if (f.recommendationId && dismiss) {
    const r = requireRow(ctx.db.recommendations, f.recommendationId)
    r.status = 'DISMISSED'
    touch(r)
  }
  log(ctx, dismiss ? '驳回核查事项' : '核实核查事项', id, 'AI', comment)
  return { id, version: f.version }
}
export function scanVersions(db: DB, b: JobInput, allowed: (id: string) => boolean) {
  const docs = db.reports.filter(
    (d) => allowed(d.patientId) && (!b.patientId || d.patientId === b.patientId),
  )
  const selected = docs.filter(
    (d) =>
      (!b.from || d.examDate >= b.from) &&
      (!b.to || d.examDate <= b.to) &&
      (b.scope === 'ALL' ||
        b.scope === 'PATIENT' ||
        (b.scope === 'ORIGINAL' ? ['ORIGINAL', 'CONSULT'] : ['RECHECK', 'SUPPLEMENT']).includes(d.kind)),
  )
  // Add the same round's evidence so a narrowed date filter cannot hide a later correction.
  const scope = new Set(selected.flatMap((d) => documentRounds(db, d).map((r) => r.id)))
  return docs
    .filter((d) => selected.includes(d) || [...scope].some((id) => reportInRound(db, d, id)))
    .map((d) => d.currentVersionId)
}
export const auditHandlers: Handlers<
  | 'auditSummary'
  | 'createJob'
  | 'job'
  | 'jobs'
  | 'retryJob'
  | 'findings'
  | 'finding'
  | 'evidence'
  | 'dismiss'
  | 'confirm'
  | 'correctRecommendation'
> = {
  auditSummary(ctx) {
    const { db, me } = ctx
    const patients = db.patients.filter((p) => patientAllowed(ctx, p))
    const pending = visibleFindings(ctx).filter((f) => f.status === 'PENDING_REVIEW')
    const jobs = db.jobs.filter((j) => j.doctorId === me.id)
    const scanned = new Set(
      jobs.filter((j) => ['PARTIAL_FAILED', 'SUCCEEDED'].includes(j.status)).flatMap((j) => j.versionIds),
    )
    return {
      patients: patients.length,
      pendingDocs: db.reports.filter(
        (r) => patients.some((p) => p.id === r.patientId) && !scanned.has(r.currentVersionId),
      ).length,
      pendingFindings: pending.length,
      gaps:
        pending.filter((f) => f.kind === 'DATA_GAP').length +
        jobs.filter((j) => j.status === 'FAILED').length,
      enabled: db.settings.aiEnabled,
    }
  },
  createJob(ctx, b) {
    const { db } = ctx
    valid(!b.from || !b.to || b.from <= b.to, '核查时间区间无效')
    valid(b.scope !== 'PATIENT' || b.patientId, '请选择需核查的患者')
    if (b.patientId) doctorPatient(ctx, b.patientId)
    const ids = scanVersions(db, b, (id) => patientAllowed(ctx, requireRow(db.patients, id)))
    return queue(ctx, b, ctx.me.id, ids, null)
  },
  job: (ctx, _, id) => accessibleJob(ctx, id),
  jobs(ctx, q) {
    jobPermission(ctx)
    const admin = ctx.me.role === 'ADMIN'
    return paginate(
      ctx.db.jobs
        .filter(
          (j) =>
            (admin || j.doctorId === ctx.me.id) &&
            filters(q, { ...j, patientId: j.patientId ?? undefined }, j.scope),
        )
        .map((j) => summarizeJob(j, admin)),
      q,
    )
  },
  retryJob(ctx, b, id) {
    jobPermission(ctx, true)
    const j = accessibleJob(ctx, id)
    checkVersion(j, b.expectedVersion)
    ensure(['FAILED', 'PARTIAL_FAILED'].includes(j.status), '只能重试失败任务')
    ensure(
      !ctx.db.jobs.some((x) => x.retryOf === j.id && ['QUEUED', 'RUNNING'].includes(x.status)),
      '已有重试任务在运行',
    )
    const input = {
      scope: j.scope,
      patientId: j.patientId ?? undefined,
      from: j.from ?? undefined,
      to: j.to ?? undefined,
    }
    return queue(ctx, input, j.doctorId, j.versionIds, id)
  },
  findings(ctx, q) {
    const rows = visibleFindings(ctx)
      .filter((f) => filters(q, f, f.kind))
      .map((f) => ({ ...f, patient: patientRef(requireRow(ctx.db.patients, f.patientId)) }))
    return paginate(
      rows.filter((f) => matches(q, f.patient.name, f.patient.number, f.summary)),
      q,
    )
  },
  finding: (ctx, _, id) => detail(ctx, id),
  evidence: (ctx, _, id) => detail(ctx, id).evidence,
  dismiss: (ctx, b, id) => closeFinding(ctx, id, b.expectedVersion, b.reason, true),
  confirm: (ctx, b, id) => closeFinding(ctx, id, b.expectedVersion, b.comment, false),
  correctRecommendation(ctx, b, id) {
    const f = pendingFinding(ctx, id, b.expectedVersion)
    ensure(f.recommendationId, '此事项没有可更正的候选建议')
    const r = requireRow(ctx.db.recommendations, f.recommendationId)
    ensure(r.status === 'PENDING_REVIEW', '建议已审核')
    r.period = b.period
    r.description = b.comment
    touch(r)
    f.note = b.comment
    touch(f)
    log(ctx, '更正候选建议', id, 'AI', b.comment)
    return { id, version: f.version }
  },
}
