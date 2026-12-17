import { z } from 'zod'
import { id, text, note, name, time, entity, period, version, date } from './base'
import { patientRef } from './access'
import { reportView, roundView, recommendation } from './clinical'

export const evidenceReference = z.strictObject({
  ...entity,
  documentId: id,
  documentVersionId: id,
  documentVersion: version,
  quote: z.string().min(1),
  start: z.number().int().nonnegative().describe('起始 UTF-16 码元偏移，从 0 开始'),
  end: z.number().int().positive().describe('结束 UTF-16 码元偏移，不含该位置'),
  patientId: id,
  targetId: id.nullable(),
  roundId: id.nullable(),
})
export const candidateFact = z.strictObject({
  kind: z.enum(['SCHEDULE', 'TARGET', 'ASSESSMENT', 'MATERIAL']),
  value: text,
  evidenceIds: z.array(id),
  confidence: z.number().min(0).max(1),
})
export const documentExtraction = z.strictObject({
  documentId: id,
  versionId: id,
  facts: z.array(candidateFact),
  warnings: z.array(text),
})
export const targetAssessment = z.strictObject({
  targetId: id.nullable(),
  match: z.enum(['MATCH', 'MISMATCH', 'AMBIGUOUS', 'UNKNOWN']),
  reason: text,
})
export const planChangeCandidate = z.strictObject({
  proposed: period,
  confirmed: z.boolean(),
  sourceVersionId: id,
})
export const jobInput = z.strictObject({
  scope: z.enum(['ALL', 'ORIGINAL', 'RECHECK', 'PATIENT']),
  patientId: id.optional(),
  from: date.optional(),
  to: date.optional(),
})
export const job = z.strictObject({
  ...entity,
  scope: jobInput.shape.scope,
  doctorId: id,
  patientId: id.nullable(),
  from: date.nullable(),
  to: date.nullable(),
  status: z.enum(['QUEUED', 'RUNNING', 'SUCCEEDED', 'PARTIAL_FAILED', 'FAILED', 'CANCELLED']),
  versionIds: z.array(id),
  processed: z.number().int(),
  errors: z.array(text),
  finishedAt: time.nullable(),
  retryOf: id.nullable(),
})
export const jobSummary = job
  .omit({ versionIds: true, patientId: true })
  .extend({ documentCount: z.number().int() })
export const findingKind = z.enum(['MISSING', 'PLAN_CHANGE', 'INSUFFICIENT', 'NEXT_ROUND', 'DATA_GAP'])
export const finding = z.strictObject({
  ...entity,
  jobId: id,
  patientId: id,
  roundId: id.nullable(),
  targetId: id.nullable(),
  kind: findingKind,
  status: z.enum(['PENDING_REVIEW', 'CONFIRMED', 'DISMISSED', 'RESOLVED', 'STALE']),
  summary: text,
  action: text,
  versionIds: z.array(id),
  recommendationId: id.nullable(),
  note,
  signature: text,
})
export const findingView = finding.extend({ patient: patientRef })
export const findingDetail = findingView.extend({
  reports: z.array(reportView),
  extractions: z.array(documentExtraction),
  evidence: z.array(evidenceReference),
  assessment: targetAssessment,
  changes: z.array(planChangeCandidate),
  round: roundView.nullable(),
  recommendation: recommendation.nullable(),
  coverage: z.boolean(),
  ledger: name,
})
export type Job = z.infer<typeof job>
export type JobInput = z.infer<typeof jobInput>
export type JobSummary = z.infer<typeof jobSummary>
export type Finding = z.infer<typeof finding>
export type FindingView = z.infer<typeof findingView>
export type FindingDetail = z.infer<typeof findingDetail>
export type CandidateFact = z.infer<typeof candidateFact>
export type EvidenceReference = z.infer<typeof evidenceReference>
export type DocumentExtraction = z.infer<typeof documentExtraction>
export type TargetAssessment = z.infer<typeof targetAssessment>
export type PlanChangeCandidate = z.infer<typeof planChangeCandidate>
