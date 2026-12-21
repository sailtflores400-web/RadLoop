import dayjs from 'dayjs'
import type {
  Finding,
  Job,
  EvidenceReference,
  DocumentExtraction,
  PlanChangeCandidate,
  TargetAssessment,
} from '@/contracts/audit'
import type { Report, ReportVersion, Round } from '@/contracts/clinical'
import type { Period } from '@/contracts/base'
import { insert, record, requireRow, find, now, touch, type DB } from '../repositories/schema'
import {
  activePlan,
  currentTask,
  documentRounds,
  patientRef,
  reportInRound,
  reportView,
  roundView,
} from './views'
import { notify, type Context } from './context'
import { calendarDay, periodText } from '@/utils/period'

function sentences(content: string) {
  return content
    .split(/(?<=[。！？;；])|\r?\n/u)
    .map((s) => s.trim())
    .filter(Boolean)
}
function recommendationSentence(content: string) {
  return sentences(content).find(
    (s) =>
      /(复查|随访)/.test(s) &&
      /(建议|应于|定期|安排|月|再次|下次|提前)/.test(s) &&
      !/(无需|无须|不需|不再|不建议|取消|暂缓|未建议|未要求|不必|无复查|无随访|未提出|未见.{0,4}建议)/.test(
        s,
      ),
  )
}

// A deterministic stand-in for a worker. Extraction only proposes facts, never approves a plan.
export function extractPeriod(v: ReportVersion, examDate: string): Period | null {
  const referenceDate = v.signedAt ? calendarDay(v.signedAt) : examDate
  const schedule =
    recommendationSentence(v.content) ??
    (v.conclusion === 'CONFIRMED' && /调整至|提前至|推迟至/.test(v.content) ? v.content : '')
  if (/下个?月复查/.test(schedule))
    return { precision: 'MONTH', month: dayjs(referenceDate).add(1, 'month').format('YYYY-MM') }
  const m = schedule.match(
    /(?:(\d{4})\s*年|(次年|明年|同年|今年))?\s*(1[0-2]|0?[1-9])\s*月(?:份)?(?:复查|，|\s|。)/,
  )
  if (!m) return null
  const year = m[1]
    ? Number(m[1])
    : Number(referenceDate.slice(0, 4)) + Number(m[2] === '次年' || m[2] === '明年')
  return { precision: 'MONTH', month: year + '-' + m[3].padStart(2, '0') }
}
export function currentEvidence(db: DB, roundId: string) {
  const reports = db.reports.filter(
    (r) => reportInRound(db, r, roundId) && ['RECHECK', 'SUPPLEMENT'].includes(r.kind),
  )
  return reports.filter(
    (r) =>
      !db.supplements.some(
        (s) =>
          s.parentVersionId === r.currentVersionId &&
          reports.some((d) => d.currentVersionId === s.supplementVersionId),
      ),
  )
}
// The demo catches explicit conflicts. The real server also verifies signed spans.
function namePositions(text: string, label: string) {
  const positions: number[] = []
  if (!label) return positions
  const pair = /[0-9Ａ-Ｚａ-ｚ０-９A-Za-z_]{2}/
  let index = text.indexOf(label)
  while (index >= 0) {
    const end = index + label.length
    const left = index > 0 && pair.test(text.slice(index - 1, index + 1))
    const right = pair.test(text.slice(end - 1, end + 1))
    if (!left && !right) positions.push(index)
    index = text.indexOf(label, index + 1)
  }
  return positions
}
function onlyPartOfAnotherName(text: string, label: string, peers: string[]) {
  if (!label || !text.includes(label)) return false
  const used = new Set<number>()
  for (const other of peers) {
    if (other === label || !other.includes(label)) continue
    const offsets = namePositions(other, label)
    for (const position of namePositions(text, other))
      for (const offset of offsets) used.add(position + offset)
  }
  return namePositions(text, label).every((i) => used.has(i))
}
// Demonstrate common procedure-only records. The real server verifies the
// entire signed context again when the doctor requests completion.
function procedureOnly(text: string) {
  const facts = text
    .replace(
      /\d{1,2}[:：]\d{2}(?:[:：]\d{2})?(?:[-–—~～至到]\d{1,2}[:：]\d{2})?|[\d零〇一二两三四五六七八九十]{1,3}[时点](?:半|整|\d{1,2}分)?/g,
      '时段',
    )
    .replace(
      /(?:检查(?:医院|项目)[：:为是]?|(?<=时段)·.{1,80}·)(.{1,80}?)(?=检查医院|$)/gu,
      (_, value: string) =>
        /(?:报告|检查|CT|MRI?|超声)(?:显示|提示|示)|较前|未见|直径[约为]?\d/i.test(value) ? value : '预约',
    )
    .replace(
      /(?:低剂量)?(?:胸部)?CT|检查(?:项目)?|复查|随访|原?预约|赴约|登记|报告|材料|提交|上传|签收|结果|审核|时段/gi,
      '',
    )
  return (
    facts !== text &&
    !facts.replace(
      /\d{4}-\d{1,2}-\d{1,2}|\d{1,4}[年月日号]|[：:]|日期|时间|记录|早上|上午|中午|下午|晚上|夜间|凌晨|暂无|仅|已|于|为|未能|完成|收到|核实|行|了|中|待出/g,
      '',
    )
  )
}
function recordedWithoutFinding(text: string, label: string, peers: string[]) {
  let relevant = false
  let recorded = false
  for (const clause of text.split(/[。；，,;！!？?]/).filter(Boolean)) {
    if (clause.includes(label) && !onlyPartOfAnotherName(clause, label, peers)) relevant = true
    else if (peers.some((p) => p !== label && namePositions(clause, p).length)) relevant = false
    if (!relevant) continue
    const action = clause.replace(label, '')
    if (!action) continue
    if (!procedureOnly(action)) return false
    recorded = true
  }
  return recorded
}
export function deniesAssessment(v: Pick<ReportVersion, 'content'>, label: string, peers: string[] = []) {
  if (onlyPartOfAnotherName(v.content, label, peers)) return true
  const text = v.content.replace(/(^|[，,\s])医院(?=[：:\s])/g, '$1检查医院').replace(/\s|本次|此次/g, '')
  if (recordedWithoutFinding(text, label.replace(/\s/g, ''), peers)) return true
  if (
    /未(?:见明确|被|能|作出?)?(?:评价|评估|对照)|(?:没有|无法)(?:评价|评估)|(?:未|不)在(?:扫描|检查)范围|未(?:被|予)?(?:提及|描述)(?=$|[。；，])|仅列为复查对象/.test(
      text,
    )
  )
    return true
  const statement = text.replaceAll(label.replace(/\s/g, ''), '').replace(/[。；，,]/g, '')
  return /^(?:拟对照|下月复查|需补证)/.test(statement)
}
export function conflictingTarget(db: DB, r: Round, v: ReportVersion) {
  const target = requireRow(db.targets, r.targetId)
  const peers = db.targets.filter((t) => t.patientId === r.patientId).map((t) => t.label)
  return deniesAssessment(v, target.label, peers)
}
export function matchesTarget(db: DB, r: Round, v: ReportVersion) {
  const target = requireRow(db.targets, r.targetId)
  if (conflictingTarget(db, r, v)) return false
  if (
    db.reportLinks.some(
      (l) =>
        l.reportVersionId === v.id &&
        l.roundId === r.id &&
        l.targetId === r.targetId &&
        l.status === 'ACTIVE',
    )
  )
    return true
  if (v.targetIds.length) return v.targetIds.includes(r.targetId)
  const ambiguous =
    db.targets.filter((t) => t.patientId === r.patientId && t.label === target.label).length > 1
  return !ambiguous && v.content.includes(target.label) && !/(未提及|未描述|缺少|未涉及)/.test(v.content)
}
export function invalidateVersion(db: DB, id: string) {
  for (const f of db.findings.filter((f) => f.versionIds.includes(id) && f.status !== 'STALE')) {
    f.status = 'STALE'
    touch(f)
  }
  for (const rec of db.recommendations.filter(
    (x) => x.sourceVersionId === id && x.status === 'PENDING_REVIEW',
  )) {
    rec.status = 'STALE'
    touch(rec)
  }
}
export function resolveFindings(db: DB, roundId: string, kind: Finding['kind']) {
  for (const f of db.findings.filter(
    (f) => f.roundId === roundId && f.kind === kind && ['PENDING_REVIEW', 'CONFIRMED'].includes(f.status),
  )) {
    f.status = 'RESOLVED'
    touch(f)
  }
}
export function syncMissing(db: DB, r: Round) {
  const plan = activePlan(db, r.id)
  const booked = db.appointments.some((a) => a.roundId === r.id && a.status === 'BOOKED')
  for (const f of db.findings.filter(
    (f) => f.roundId === r.id && f.kind === 'MISSING' && f.status === 'PENDING_REVIEW',
  )) {
    f.signature = [r.patientId, r.id, r.targetId, 'MISSING'].join('|')
    f.summary =
      '有效计划为 ' +
      periodText(plan.period) +
      '，' +
      (booked ? '已有预约，未见执行任务' : '未见执行任务或有效预约')
    f.action = '核实计划后登记任务，自动关联同轮次已有预约。'
    touch(f)
  }
}
export function attachStandaloneFinding(db: DB, r: Round, versionId: string) {
  for (const f of db.findings.filter(
    (f) =>
      !f.roundId &&
      f.kind === 'MISSING' &&
      f.status === 'PENDING_REVIEW' &&
      f.versionIds.includes(versionId),
  )) {
    f.roundId = r.id
    f.targetId = r.targetId
    const analysis = db.analyses[f.id]
    analysis.assessment.targetId = r.targetId
    for (const e of db.evidence.filter((e) => analysis.evidenceIds.includes(e.id))) {
      e.roundId = r.id
      e.targetId = r.targetId
      touch(e)
    }
  }
  syncMissing(db, r)
}
function evidence(
  db: DB,
  report: Report,
  version: ReportVersion,
  targetId: string | null,
  roundId: string | null,
  quote: string,
): EvidenceReference {
  const start = Array.from(version.content.slice(0, version.content.indexOf(quote))).length
  const old = db.evidence.find(
    (e) =>
      e.documentVersionId === version.id &&
      e.start === start &&
      e.targetId === targetId &&
      e.roundId === roundId,
  )
  return (
    old ??
    insert(db.evidence, {
      ...record(),
      documentId: report.id,
      documentVersionId: version.id,
      documentVersion: version.version,
      quote,
      start,
      end: start + Array.from(quote).length,
      patientId: report.patientId,
      targetId,
      roundId,
    })
  )
}
function analyze(db: DB, job: Job, docs: Report[], round?: Round) {
  const patientId = docs[0].patientId
  const patient = requireRow(db.patients, patientId)
  const versions = docs.map((d) => requireRow(db.reportVersions, d.currentVersionId))
  const roundId = round?.id ?? null
  const targetId = round?.targetId ?? (versions[0].targetIds.length === 1 ? versions[0].targetIds[0] : null)
  const task = round ? currentTask(db, round.id) : null
  const plan = round ? activePlan(db, round.id) : null
  const appointments = db.appointments.filter((a) => a.roundId === roundId && a.status === 'BOOKED')
  const changes: PlanChangeCandidate[] = []
  const evidenceIds: string[] = []
  const extractions: DocumentExtraction[] = docs.map((doc, i) => {
    const v = versions[i],
      parts = sentences(v.content)
    const proposed = extractPeriod(v, doc.examDate)
    const planText =
      recommendationSentence(v.content) ??
      (proposed ? parts.find((s) => /调整至|提前至|推迟至/.test(s)) : undefined)
    const evaluation = parts.find((s) => s !== planText && /结节|病灶|评价|未提及|未描述/.test(s))
    const facts: DocumentExtraction['facts'] = []
    function addFact(kind: DocumentExtraction['facts'][number]['kind'], quote: string, confidence: number) {
      const ref = evidence(db, doc, v, targetId, roundId, quote)
      evidenceIds.push(ref.id)
      facts.push({ kind, value: ref.quote, confidence, evidenceIds: [ref.id] })
    }
    if (planText) addFact('SCHEDULE', planText, proposed ? 0.96 : 0.76)
    if (evaluation) addFact(doc.kind === 'ORIGINAL' ? 'TARGET' : 'ASSESSMENT', evaluation, 0.82)
    if (!facts.length) addFact('MATERIAL', parts[0] ?? v.content, 0.68)
    if (doc.kind === 'CONSULT' && proposed)
      changes.push({ sourceVersionId: v.id, proposed, confirmed: v.conclusion === 'CONFIRMED' })
    return {
      documentId: doc.id,
      versionId: v.id,
      facts,
      warnings: v.conclusion === 'DISCUSSION' ? ['会诊仍在讨论，未确认计划变更'] : [],
    }
  })
  const latest = round ? currentEvidence(db, round.id).filter((r) => docs.some((d) => d.id === r.id)) : []
  const assessment: TargetAssessment = { targetId, match: 'UNKNOWN', reason: '暂无有效复查评价' }
  if (round && latest.length) {
    const checked = latest.map((r) =>
      matchesTarget(db, round, requireRow(db.reportVersions, r.currentVersionId)),
    )
    assessment.match = checked.every(Boolean) ? 'MATCH' : checked.some(Boolean) ? 'AMBIGUOUS' : 'MISMATCH'
    assessment.reason =
      assessment.match === 'MATCH'
        ? '发现原目标的评价语句，仍需医生核实。'
        : '报告未能一致评价原随访对象，请核实部位与目标标识。'
  }
  function add(
    kind: Finding['kind'],
    summary: string,
    action: string,
    recommendationId: string | null = null,
  ) {
    const versionIds = versions.map((v) => v.id)
    const relevant =
      kind === 'PLAN_CHANGE'
        ? docs.filter((d) => d.kind === 'CONSULT').map((d) => d.currentVersionId)
        : kind === 'NEXT_ROUND' && recommendationId
          ? [recommendationId]
          : roundId && ['MISSING', 'DATA_GAP'].includes(kind)
            ? []
            : versionIds.slice()
    const signature = [patientId, roundId, targetId, kind, ...relevant.sort()].join('|')
    if (db.findings.some((f) => f.signature === signature && f.status !== 'STALE')) return
    if (kind === 'INSUFFICIENT' && roundId)
      for (const earlier of db.findings.filter(
        (f) =>
          f.roundId === roundId && f.kind === kind && ['CONFIRMED', 'PENDING_REVIEW'].includes(f.status),
      )) {
        earlier.status = 'STALE'
        touch(earlier)
      }
    const f = insert(db.findings, {
      ...record(),
      jobId: job.id,
      patientId,
      roundId,
      targetId,
      kind,
      status: 'PENDING_REVIEW',
      summary,
      action,
      versionIds,
      recommendationId,
      note: '',
      signature,
    })
    db.analyses[f.id] = { extractions, assessment, changes, evidenceIds }
    notify(
      db,
      patient.doctorId,
      'DOCTOR',
      '新增核查事项',
      patient.name + ' · ' + summary,
      '/doctor/audit/' + f.id,
      '智能核查',
    )
  }
  const gap = patient.ledger !== 'AVAILABLE' || !patient.coverage
  if (gap) {
    add(
      'DATA_GAP',
      patient.ledger === 'UNAVAILABLE'
        ? '任务台账暂不可用，无法判断登记情况'
        : '核查范围不完整，无法排除院外记录',
      '补齐台账和覆盖范围后重新核查。',
    )
    job.errors.push(patient.number + ' · 缺少完整数据覆盖')
  } else if (
    !task &&
    (!round || round.status === 'OPEN') &&
    docs.some((d, i) => d.kind === 'ORIGINAL' && recommendationSentence(versions[i].content))
  ) {
    const summary = plan
      ? '有效计划为 ' +
        periodText(plan.period) +
        '，' +
        (appointments.length ? '已有预约，未见执行任务' : '未见执行任务或有效预约')
      : '独立签发报告有复查建议，未关联正式计划'
    add(
      'MISSING',
      summary,
      plan ? '核实计划后登记任务，自动关联同轮次已有预约。' : '先确认随访对象与正式计划，再登记任务。',
    )
  }
  if (docs.some((d) => d.kind === 'CONSULT')) {
    const discussion = versions.some((v) => v.conclusion === 'DISCUSSION')
    add(
      'PLAN_CHANGE',
      discussion ? '存在尚未确认的会诊建议' : '发现正式会诊对原复查时间的调整',
      discussion ? '保持当前计划，待医生核实。' : '核对当前计划与会诊版本是否一致。',
    )
  }
  if (round?.status === 'OPEN' && latest.length && assessment.match !== 'MATCH')
    add('INSUFFICIENT', assessment.reason, '要求补充原目标评价，或人工核对最新证据。')
  if (
    task &&
    !latest.length &&
    db.feedback.some((x) => x.taskId === task.id && /外院|未拿到|没有拿到/.test(x.content))
  )
    add('INSUFFICIENT', '患者反馈已在外院检查，尚缺正式报告', '提醒患者补齐外院报告。')
  if (round && targetId) {
    for (const d of latest) {
      const v = requireRow(db.reportVersions, d.currentVersionId),
        period = extractPeriod(v, d.examDate)
      if (!period || !/(建议|下次|再次|次年)/.test(v.content) || !matchesTarget(db, round, v)) continue
      const rec =
        db.recommendations.find((x) => x.sourceVersionId === v.id && x.targetId === targetId) ??
        insert(db.recommendations, {
          ...record(),
          patientId,
          targetId,
          roundId,
          sourceVersionId: v.id,
          exam: d.exam,
          period,
          description: v.content,
          status: 'PENDING_REVIEW',
          nextRoundId: null,
        })
      if (rec.status === 'PENDING_REVIEW')
        add(
          'NEXT_ROUND',
          '新建议为 ' + periodText(rec.period) + '复查 ' + d.exam,
          '独立审核下一轮建议，本轮任务不会自动延续。',
          rec.id,
        )
    }
  }
}
export function finish(db: DB, job: Job) {
  const groups = new Map<string, Report[]>()
  for (const versionId of job.versionIds) {
    const doc = db.reports.find((r) => r.currentVersionId === versionId)
    if (!doc) {
      job.errors.push('报告版本已更正，请重新核查')
      continue
    }
    const rounds = documentRounds(db, doc)
    const keys = rounds.length ? rounds.map((r) => r.id) : [doc.id]
    for (const key of keys) groups.set(key, [...(groups.get(key) ?? []), doc])
    job.processed++
  }
  for (const [key, docs] of groups) {
    const round = find(db.rounds, key)
    // Never issue a conclusion for a partial round if a new report arrived or a version changed in flight.
    if (round && db.reports.some((d) => reportInRound(db, d, round.id) && !docs.includes(d))) {
      job.errors.push('同轮次证据已变化，请按最新文档重新核查')
      continue
    }
    analyze(db, job, docs, round)
  }
  job.status = !job.processed ? 'FAILED' : job.errors.length ? 'PARTIAL_FAILED' : 'SUCCEEDED'
  if (!job.processed) job.errors.push('范围内没有可核查的有效文档')
  job.finishedAt = now()
  touch(job)
}
export function advanceJobs(db: DB) {
  for (const job of db.jobs.filter((x) => ['QUEUED', 'RUNNING'].includes(x.status))) {
    const age = Date.now() - Date.parse(job.createdAt)
    if (!db.settings.aiEnabled) {
      job.status = 'CANCELLED'
      job.finishedAt = now()
      touch(job)
      continue
    }
    if (age > 2400) {
      finish(db, job)
      notify(
        db,
        job.doctorId,
        'DOCTOR',
        '智能核查已结束',
        '已处理 ' + job.processed + ' 份文档，' + job.errors.length + ' 项需要核实。',
        '/doctor/audit',
        '智能核查',
      )
    } else if (age > 550 && job.status === 'QUEUED') {
      job.status = 'RUNNING'
      touch(job)
    }
  }
}
export function findingDetail(ctx: Context, f: Finding) {
  const { db } = ctx
  const { extractions, assessment, changes, evidenceIds } = db.analyses[f.id],
    p = requireRow(db.patients, f.patientId)
  const r = find(db.rounds, f.roundId)
  const reports = f.versionIds.map((id) => {
    const v = requireRow(db.reportVersions, id)
    const doc = requireRow(db.reports, v.reportId)
    return reportView(ctx, { ...doc, currentVersionId: v.id }, f.roundId)
  })
  // A past exam alone is not a recommended exam. Require the same signed
  // schedule quote to name both the target and the exam before prefilling.
  let planSuggestion = null
  if (f.status === 'PENDING_REVIEW' && f.kind === 'MISSING' && !r && reports.length === 1) {
    const { current, target, exam, examDate, kind, status } = reports[0]
    const quote = extractions
      .find((x) => x.versionId === current.id)
      ?.facts.find((x) => x.kind === 'SCHEDULE')?.value
    const period = extractPeriod(current, examDate)
    if (
      kind === 'ORIGINAL' &&
      status === 'VERIFIED' &&
      target &&
      target.id === f.targetId &&
      quote?.includes(target.label) &&
      quote.includes(exam) &&
      period
    )
      planSuggestion = { sourceVersionId: current.id, targetLabel: target.label, exam, period }
  }
  return {
    ...f,
    patient: patientRef(p),
    reports,
    planSuggestion,
    extractions,
    assessment,
    changes,
    evidence: db.evidence.filter((e) => evidenceIds.includes(e.id)),
    round: r ? roundView(ctx, r) : null,
    recommendation: find(db.recommendations, f.recommendationId) ?? null,
    ledger: p.ledger,
    coverage: p.coverage,
  }
}
