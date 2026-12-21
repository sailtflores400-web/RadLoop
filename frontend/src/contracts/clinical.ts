import { z } from 'zod'
import { id, text, verbatim, note, name, date, time, entity, period, version } from './base'
import { patientRef } from './access'

export const fileRecord = z.strictObject({
  ...entity,
  name,
  type: name,
  size: z.number().int().positive(),
  ownerId: id,
})
export const target = z.strictObject({
  ...entity,
  patientId: id,
  label: name,
  identifier: name,
  description: note,
})
export const caseInput = z.strictObject({
  patientId: id,
  exam: name,
  examDate: date,
  department: name,
  reportIds: z.array(id),
  reportVersionIds: z.array(id),
  fileIds: z.array(id),
  content: text,
  opinion: text,
  targetId: id.nullable(),
  targetLabel: note,
  period: period.nullable(),
  requirements: note,
})
export const caseVersion = caseInput.extend({ ...entity, caseId: id, authorId: id, reason: note })
export const receipt = z.strictObject({
  ...entity,
  publicationId: id,
  caseVersionId: id,
  patientId: id,
  status: z.enum(['PENDING', 'ACKNOWLEDGED']),
  receivedAt: time.nullable(),
  userId: id.nullable(),
})
export const publication = z.strictObject({
  ...entity,
  caseVersionId: id,
  caseId: id,
  publisherId: id,
  publisherName: name,
  status: z.enum(['PUBLISHED', 'WITHDRAWN', 'SUPERSEDED', 'VOIDED']),
  reason: note,
})
export const caseSheet = z.strictObject({
  ...entity,
  number: name,
  patientId: id,
  doctorId: id,
  currentVersionId: id,
  status: z.enum(['DRAFT', 'PUBLISHED', 'WITHDRAWN', 'SUPERSEDED', 'VOIDED']),
})
export const caseView = caseSheet.extend({
  patient: patientRef,
  current: caseVersion,
  publication: publication.nullable(),
  receipt: receipt.nullable(),
  taskStatus: z.string().nullable(),
  roundId: id.nullable(),
  files: z.array(fileRecord),
})
export const historyItem = caseVersion.extend({
  publication: publication.nullable(),
  receipt: receipt.nullable(),
})

export const round = z.strictObject({
  ...entity,
  patientId: id,
  targetId: id,
  sequence: version,
  resultUnderReview: z.boolean(),
  status: z.enum(['OPEN', 'COMPLETED', 'CANCELLED']),
  caseId: id.nullable(),
  result: note,
  completedAt: time.nullable(),
})
export const plan = z.strictObject({
  ...entity,
  roundId: id,
  doctorId: id,
  exam: name,
  period,
  requirements: text,
  status: z.enum(['PENDING_REVIEW', 'ACTIVE', 'SUPERSEDED', 'CANCELLED']),
  sourceVersionId: id.nullable(),
  previousId: id.nullable(),
  caseVersionId: id.nullable().optional(),
})
export const planInput = z.strictObject({
  patientId: id,
  targetId: id.nullable(),
  targetLabel: name,
  caseId: id.nullable(),
  caseVersionId: id.nullable().optional(),
  exam: name,
  period,
  requirements: text,
  sourceVersionId: id.nullable(),
})
export const recommendation = z.strictObject({
  ...entity,
  patientId: id,
  targetId: id,
  roundId: id.nullable(),
  sourceVersionId: id,
  exam: name,
  period,
  description: text,
  status: z.enum(['PENDING_REVIEW', 'CONFIRMED', 'DISMISSED', 'STALE']),
  nextRoundId: id.nullable(),
})
export const task = z.strictObject({
  ...entity,
  roundId: id,
  patientId: id,
  planId: id,
  departmentId: id,
  status: z.enum([
    'PENDING_ASSIGNMENT',
    'PENDING_ACCEPTANCE',
    'IN_PROGRESS',
    'PENDING_REVIEW',
    'COMPLETED',
    'CANCELLED',
  ]),
  assignedId: id.nullable(),
  requiresCoordination: z.boolean().optional(),
  ownerId: id.nullable(),
  appointmentId: id.nullable(),
  acceptedAt: time.nullable(),
})
export const appointment = z.strictObject({
  verificationPending: z.boolean().optional(),
  ...entity,
  patientId: id,
  roundId: id.nullable(),
  exam: name,
  hospital: name,
  date,
  slot: name,
  status: z.enum(['BOOKED', 'CANCELLED', 'FULFILLED']),
  reason: note,
})
export const reschedule = z.strictObject({
  ...entity,
  patientId: id,
  appointmentId: id,
  taskId: id,
  originalDate: date,
  desiredDate: date,
  reason: text,
  notes: note,
  status: z.enum(['PENDING', 'PROCESSING', 'APPROVED', 'REJECTED', 'CANCELLED']),
  response: note,
  needsDoctor: z.boolean(),
})
export const handover = z.strictObject({
  ...entity,
  taskId: id,
  fromId: id,
  toId: id,
  fromName: name,
  toName: name,
  patientName: name,
  reason: text,
  done: text,
  remaining: text,
  status: z.enum(['PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED']),
  response: note,
  decidedAt: time.nullable(),
})
export const contact = z.strictObject({
  ...entity,
  patientId: id,
  taskId: id,
  author: name,
  kind: z.enum(['PHONE', 'REMINDER', 'EXCEPTION', 'VISIT']),
  content: text,
})
export const disputeScope = z.enum(['EXAM', 'REPORT', 'TASK', 'TARGET'])
export const feedback = z.strictObject({
  ...entity,
  patientId: id,
  taskId: id,
  patientName: name,
  content: text,
  status: z.enum(['OPEN', 'ESCALATED', 'REPLIED', 'RESOLVED']),
  dispute: disputeScope.optional(),
  reportVersionId: id.optional(),
  reportLabel: z.string().optional(),
  origin: z.string().describe('争议来源目标与轮次，仅主管医生').optional(),
  replies: z.array(
    z.strictObject({ at: time, author: name, content: text, internal: z.boolean().optional() }),
  ),
})
export const reportKind = z.enum(['ORIGINAL', 'CONSULT', 'RECHECK', 'SUPPLEMENT'])
export const reportVersion = z.strictObject({
  ...entity,
  reportId: id,
  patientId: id,
  content: verbatim,
  signedAt: time.nullable().describe('原件签发时间，未知时为 null'),
  receivedAt: time,
  fileIds: z.array(id),
  targetIds: z.array(id),
  conclusion: z.enum(['CONFIRMED', 'DISCUSSION', 'UNSPECIFIED']),
  previousVersionId: id.nullable(),
})
export const report = z.strictObject({
  ...entity,
  code: name,
  patientId: id,
  kind: reportKind,
  roundId: id.nullable(),
  hospital: name,
  exam: name,
  examDate: date,
  currentVersionId: id,
  status: z.enum(['SUBMITTED', 'PENDING_CHECK', 'NEEDS_SUPPLEMENT', 'VERIFIED', 'STALE']),
  source: z.enum(['HOSPITAL', 'PATIENT', 'IMPORT']),
  checkNote: note,
})
export const reportLink = z.strictObject({
  ...entity,
  reportId: id,
  reportVersionId: id,
  patientId: id,
  targetId: id,
  roundId: id,
  doctorId: id,
  comment: text,
  status: z.enum(['ACTIVE', 'STALE']),
})
export const supplementRelation = z.strictObject({
  ...entity,
  parentVersionId: id,
  supplementVersionId: id,
})
export const reportInput = z.strictObject({
  taskId: id,
  hospital: name,
  examDate: date,
  signedAt: time.nullable().optional(),
  content: verbatim,
  fileIds: z.array(id).min(1),
  supplementsVersionId: id.nullable(),
})
export const reportView = report.extend({
  shared: z.boolean(),
  patient: patientRef,
  current: reportVersion,
  files: z.array(fileRecord),
  supplementsVersionId: id.nullable(),
  taskId: id.nullable(),
  ownerId: id.nullable(),
  target: target.nullable(),
})
export const request = z.strictObject({
  ...entity,
  roundId: id,
  author: name,
  reason: text,
  reportVersionId: id.nullable(),
  status: z.enum(['OPEN', 'SUBMITTED', 'RESOLVED', 'SUPERSEDED']),
})
export const review = z.strictObject({
  ...entity,
  roundId: id,
  doctorId: id,
  decision: z.enum([
    'CONFIRM_COMPLETE',
    'REQUEST_SUPPLEMENT',
    'CONFIRM_PLAN',
    'CHANGE_PLAN',
    'APPROVE_NEXT',
    'DISMISS_NEXT',
    'CONFIRM_TARGET',
    'LINK_EVIDENCE',
    'REGISTER',
    'CANCEL_PLAN',
    'REVIEW_CORRECTION',
    'REVIEW_BOOKING',
    'START_NEXT',
    'SET_COMPARISON',
  ]),
  evidenceIds: z.array(id),
  comment: text,
})
export const timeline = z.strictObject({ at: time, title: name, description: z.string(), actor: name })
export const dutyItem = z.strictObject({
  id,
  version,
  patientNumber: name,
  department: name,
  assignedName: name.nullable(),
  period,
  status: z.enum(['PENDING_ASSIGNMENT', 'PENDING_ACCEPTANCE']),
  overdue: z.boolean(),
  lastReminderAt: time.nullable(),
})
export const taskView = task.extend({
  patient: patientRef,
  target,
  plan,
  round,
  appointment: appointment.nullable(),
  assignedName: name.nullable(),
  ownerName: name.nullable(),
  overdue: z.boolean(),
  needsSupplement: z.boolean(),
  pendingHandover: handover.nullable(),
  contacted: z.boolean(),
})
export const planPublication = z.strictObject({
  ...entity,
  planId: id,
  status: publication.shape.status,
  receivedAt: time.nullable(),
  reason: note,
})
export const roundView = round.extend({
  published: planPublication.nullable().optional(),
  examinedAt: date.nullable().optional(),
  materialReceipt: z
    .enum(['NONE', 'PENDING_CHECK', 'VERIFIED'])
    .describe('仅患者有材料读取权限时返回本轮有效材料收件状态。核对通过不表示已送审或医生已评价')
    .optional(),
  patient: patientRef,
  target,
  plan,
  task: taskView.nullable(),
  appointments: z.array(appointment),
  overdue: z.boolean(),
})
export const roundSummary = round
  .pick({
    id: true,
    sequence: true,
    status: true,
    resultUnderReview: true,
    targetId: true,
    completedAt: true,
  })
  .extend({
    label: name,
    identifier: name,
    period,
    exam: name,
    planStatus: plan.shape.status,
    taskStatus: task.shape.status.nullable(),
    examinedAt: date.nullable(),
  })
export const reportSource = report.pick({ code: true, kind: true, status: true, examDate: true }).extend({
  id: id.describe('实际引用的报告版本，不随更正替换正文'),
  reportId: id,
  version,
  currentVersion: version,
  content: verbatim,
})
const verification = z.strictObject({
  reviewId: id,
  current: z.boolean().describe('当前医生的目标核实记录仍与本轮证据一致。提交时再次校验，不表示允许结案'),
  citations: z.array(
    z.strictObject({
      documentId: id,
      versionId: id,
      code: name,
      version,
      currentVersion: version,
      start: z.number().int().nonnegative(),
      end: z.number().int().positive(),
      quote: verbatim,
    }),
  ),
})
export const roundDetail = roundView.extend({
  targetRounds: z.array(roundSummary).describe('同一档案同一目标标识的轮次，仅主管医生').optional(),
  sources: z
    .array(reportSource)
    .describe('历次计划及指定对照所引原件，仅有报告阅读权的主管医生')
    .optional(),
  resultReview: z
    .strictObject({ name, at: time })
    .describe('公开结果对应的正式决定签署人及签署时间')
    .optional(),
  submission: z
    .strictObject({ author: name, at: time, versionIds: z.array(id), comment: text })
    .describe('当前送审批次的院内说明，仅授权审核医生')
    .optional(),
  disputes: z.array(feedback).describe('影响本轮依据的未决差异，仅获授权的主管').optional(),
  verification: verification.nullable().optional(),
  matchedBooking: appointment.nullable().optional(),
  bookingChoices: z
    .array(appointment.pick({ id: true, hospital: true, date: true, slot: true }))
    .optional(),
  plans: z.array(plan),
  requests: z.array(request),
  reports: z.array(reportView),
  contacts: z.array(contact),
  changes: z.array(reschedule),
  timeline: z.array(timeline),
  recommendations: z.array(recommendation),
  reviews: z.array(review),
  publications: z.array(planPublication).optional(),
  comparisonVersionId: id.nullable().optional(),
  receipt: receipt.nullable(),
})
export const appointmentView = appointment.extend({
  targetId: id.optional(),
  patient: patientRef,
  taskId: id.nullable(),
  ownerId: id.nullable(),
  linked: z.boolean(),
})
export const changeView = reschedule.extend({ patient: patientRef, ownerId: id.nullable(), appointment })
export const assignment = z.strictObject({
  ...entity,
  taskId: id,
  nurseId: id,
  actorId: id,
  kind: z.enum(['ASSIGN', 'ACCEPT', 'TRANSFER']),
  handoverId: id.nullable(),
})
export const responsibility = z.strictObject({
  ...entity,
  patientId: id,
  userId: id,
  role: z.enum(['DOCTOR', 'NURSE']),
  taskId: id.nullable(),
  validFrom: time,
  validTo: time.nullable(),
  changedBy: id.nullable(),
  reason: note,
})
export const responsibilityView = responsibility.extend({ name, actor: name.nullable() })
export type CaseInput = z.infer<typeof caseInput>
export type CaseView = z.infer<typeof caseView>
export type PlanInput = z.infer<typeof planInput>
export type Plan = z.infer<typeof plan>
export type Round = z.infer<typeof round>
export type RoundView = z.infer<typeof roundView>
export type RoundSummary = z.infer<typeof roundSummary>
export type ReportSource = z.infer<typeof reportSource>
export type RoundDetail = z.infer<typeof roundDetail>
export type Task = z.infer<typeof task>
export type TaskView = z.infer<typeof taskView>
export type Report = z.infer<typeof report>
export type ReportView = z.infer<typeof reportView>
export type ReportInput = z.infer<typeof reportInput>
export type ReportVersion = z.infer<typeof reportVersion>
export type Appointment = z.infer<typeof appointment>
export type ChangeView = z.infer<typeof changeView>
export type Handover = z.infer<typeof handover>
export type Feedback = z.infer<typeof feedback>
export type Recommendation = z.infer<typeof recommendation>
export type Target = z.infer<typeof target>
export type FileRecord = z.infer<typeof fileRecord>
