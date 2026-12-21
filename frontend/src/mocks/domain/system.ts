import { date, name, text, time } from '@/contracts/base'
import type { Payload } from '@/contracts/api'
import { calendarDay } from '@/utils/period'
import type { ImportRow } from '@/contracts/operations'
import {
  BusinessError,
  checkVersion,
  ensure,
  insert,
  record,
  reference,
  requireRow,
  touch,
  valid,
} from '../repositories/schema'
import { resetSnapshot } from '../repositories/store'
import { log, matches, paginate, type Context, type Handlers } from './context'
import { makeTask } from './followups'
import { activePlan } from './views'
import { advanceJobs, resolveFindings, syncMissing } from './inference'
function importRow(ctx: Context, source: Payload<'import'>['source'], row: ImportRow) {
  const { db } = ctx
  const patient = db.patients.find((p) => p.number === row.number)
  valid(patient, '档案编号不存在')
  const round = row.roundId ? requireRow(db.rounds, row.roundId) : null
  valid(!round || round.patientId === patient.id, '轮次与档案不匹配')
  if (source === 'LEDGER') {
    valid(round, '任务台账需要轮次编号')
    makeTask(ctx, round, '院内台账导入', true)
    patient.ledger = 'AVAILABLE'
    patient.coverage = true
    touch(patient)
    resolveFindings(db, round.id, 'DATA_GAP')
    return
  }
  const examDate = date.parse(row.date)
  if (source === 'APPOINTMENT') {
    valid(round && round.status === 'OPEN', '需要有效的轮次')
    ensure(!db.appointments.some((a) => a.roundId === round.id && a.status === 'BOOKED'), '该轮次已有预约')
    insert(db.appointments, {
      ...record(),
      patientId: patient.id,
      roundId: round.id,
      exam: activePlan(db, round.id).exam,
      hospital: name.parse(row.hospital || db.settings.hospital),
      date: examDate,
      slot: name.parse(row.slot || '上午'),
      status: 'BOOKED',
      reason: '',
    })
    syncMissing(db, round)
    touch(round)
    return
  }
  const code = name.parse(row.code),
    exam = name.parse(row.exam),
    content = text.parse(row.content),
    signedAt = row.signedAt ? time.parse(row.signedAt) : null
  valid(!signedAt || calendarDay(signedAt) >= examDate, '报告签发时间不能早于检查日期')
  valid(
    source !== 'CONSULT' || !row.confirmed || ['true', 'false'].includes(row.confirmed),
    '会诊确认列须填写 true、false 或留空',
  )
  ensure(!db.reports.some((r) => r.code === code && r.patientId === patient.id), '文档已导入')
  const v = record()
  const doc = insert(db.reports, {
    ...record(),
    patientId: patient.id,
    kind: source === 'CONSULT' ? 'CONSULT' : 'ORIGINAL',
    code,
    exam,
    examDate,
    hospital: name.parse(row.hospital || db.settings.hospital),
    roundId: round?.id ?? null,
    status: 'VERIFIED',
    source: 'IMPORT',
    checkNote: '',
    currentVersionId: v.id,
  })
  insert(db.reportVersions, {
    ...v,
    reportId: doc.id,
    patientId: patient.id,
    content,
    signedAt,
    receivedAt: v.createdAt,
    fileIds: [],
    targetIds: round ? [round.targetId] : [],
    conclusion: source === 'CONSULT' && row.confirmed !== 'true' ? 'DISCUSSION' : 'CONFIRMED',
    previousVersionId: null,
  })
}
function runBatch(ctx: Context, b: Payload<'import'>, retryOf: string | null = null) {
  const { db } = ctx,
    errors: string[] = [],
    failed: typeof b.rows = []
  b.rows.forEach((row, i) => {
    try {
      importRow(ctx, b.source, row)
    } catch (e) {
      errors.push(
        '第 ' + (i + 1) + ' 行 · ' + (e instanceof BusinessError ? e.message : '请检查日期和必填字段格式'),
      )
      failed.push(row)
    }
  })
  const count = b.rows.length - errors.length
  const batch = insert(db.imports, {
    ...record(),
    source: b.source,
    fileName: b.fileName,
    coverage: '共 ' + b.rows.length + ' 条 · 成功 ' + count + ' 条 · 失败 ' + errors.length + ' 条',
    status: !count ? 'FAILED' : failed.length ? 'PARTIAL_FAILED' : 'SUCCEEDED',
    count,
    errors,
    retryOf,
  })
  if (failed.length) db.failedRows[batch.id] = failed
  log(ctx, retryOf ? '重试数据导入' : '导入业务数据', batch.id, 'SYSTEM', batch.coverage)
  return reference(batch)
}
export const systemHandlers: Handlers<
  'settings' | 'updateSettings' | 'imports' | 'import' | 'retryImport' | 'reset'
> = {
  settings: ({ db }) => db.settings,
  updateSettings(ctx, { expectedVersion, ...b }) {
    const { db } = ctx
    checkVersion(db.settings, expectedVersion)
    Object.assign(db.settings, b)
    touch(db.settings)
    if (!b.aiEnabled) advanceJobs(db)
    log(ctx, '更新系统设置', db.settings.id, 'SYSTEM')
    return reference(db.settings)
  },
  imports({ db }, q) {
    const retried = new Set(db.imports.map((b) => b.retryOf))
    return paginate(
      db.imports
        .filter(
          (b) =>
            matches(q, b.fileName, b.coverage) &&
            (!q.status || b.status === q.status) &&
            (!q.kind || b.source === q.kind),
        )
        .map((b) => ({ ...b, canRetry: !!db.failedRows[b.id]?.length && !retried.has(b.id) })),
      q,
    )
  },
  import: (ctx, b) => runBatch(ctx, b),
  retryImport(ctx, b, id) {
    const batch = requireRow(ctx.db.imports, id)
    checkVersion(batch, b.expectedVersion)
    const rows = ctx.db.failedRows[id]
    ensure(rows?.length && !ctx.db.imports.some((b) => b.retryOf === id), '没有可重试的数据')
    touch(batch)
    return runBatch(ctx, { source: batch.source, fileName: batch.fileName, rows }, id)
  },
  reset(ctx) {
    resetSnapshot(ctx.db)
    log(ctx, '重置演示数据', '', 'SYSTEM')
    return { message: '演示数据已恢复，请重新登录' }
  },
}
