import { z } from 'zod'
import { api, spec } from './api'
import { id, date, expected, name, note, period, phone, reason, ref, verbatim, text, time } from './base'
import { planInput } from './clinical'

const inbox = z.strictObject({
  ...ref.shape,
  department: name,
  numberSuffix: name,
  period,
  assigned: z.boolean(),
})
const ticket = ref.extend({ code: name, expiresAt: time })
export const reportCheck = z.strictObject({
  reportId: id,
  versionId: id,
  version: ref.shape.version,
  patientId: id,
  patientName: name,
  code: name,
  jobId: id.nullable(),
  state: z.enum([
    'QUEUED',
    'ANALYZING',
    'CHECKING',
    'CHECKED',
    'EMPTY',
    'FAILED',
    'CHECK_FAILED',
    'STALE',
    'DISABLED',
    'MANUAL',
  ]),
  pendingCount: z.number().int().nonnegative(),
  findingId: id.nullable(),
})
export type ReportCheck = z.infer<typeof reportCheck>
// Form input is trimmed by name. Direct clients must send the same canonical key.
const externalCode = name.regex(
  /^(?!.*[\u0000-\u001f\u007f\ufeff])\S(?:.*\S)?$/,
  '编号不能含首尾空白或控制字符',
)
const independent = z.strictObject({
  patientId: id,
  code: externalCode,
  exam: name,
  hospital: name,
})
const draft = z.strictObject({ plan: planInput })
const decision = expected.extend({ comment: text })
const staff = z.strictObject({ id, version: ref.shape.version, numberSuffix: name })
const extra = {
  createPatient: spec(
    'POST',
    '/patients',
    'caseSheet.create',
    z.strictObject({
      number: externalCode,
      name,
      phone,
      sex: z.enum(['男', '女']),
      age: z.number().int().min(0).max(130),
      allergies: note,
      notes: note,
    }),
    ref,
    '在授权科室建档并承担主管责任',
  ),
  issueBinding: spec(
    'POST',
    '/patients/{id}/binding-tickets',
    'caseSheet.create',
    expected,
    ticket,
    '签发或重领一次性绑定凭据',
  ),
  revokeBinding: spec(
    'POST',
    '/patients/{id}/binding-revocations',
    'caseSheet.create',
    reason,
    ref,
    '撤销凭据或解除绑定',
  ),
  unbind: spec('POST', '/patient-bindings/unbind', 'patient.self', reason, ref, '解除本人绑定'),
  coordination: spec(
    'GET',
    '/coordination',
    'patient.transfer',
    z.strictObject({}),
    z.array(staff),
    '无主管档案协调队列',
  ),
  assignmentQueue: spec(
    'GET',
    '/coordination/tasks',
    'followup.assign',
    z.strictObject({}),
    z.array(inbox),
    '授权协调人查看待重派摘要',
  ),
  reassign: spec(
    'POST',
    '/followup-tasks/{id}/reassignment',
    'followup.assign',
    reason.extend({ nurseId: id }),
    ref,
    '本科协调人重新指派护士',
  ),
  takeCase: spec(
    'POST',
    '/coordination/{id}/assign',
    'patient.transfer',
    reason.extend({ doctorId: id }),
    ref,
    '协调人指定有效主管',
  ),
  signReport: spec(
    'POST',
    '/documents',
    'report.medicalReview',
    independent.extend({
      kind: z.enum(['ORIGINAL', 'CONSULT']),
      examDate: date,
      signedAt: time,
      content: verbatim,
      targetIds: z.array(id),
      parentVersionId: id.nullable(),
      conclusion: z.enum(['CONFIRMED', 'DISCUSSION', 'UNSPECIFIED']),
    }),
    ref,
    '登记独立签署报告或关联会诊',
  ),
  recordLedger: spec(
    'POST',
    '/followup-targets/{id}/coverage',
    'followup.plan',
    expected.extend({
      source: name,
      start: date,
      end: date,
      status: z.enum(['AVAILABLE', 'PARTIAL', 'UNAVAILABLE']),
    }),
    ref,
    '主管核实目标范围内的执行台账',
  ),
  externalBooking: spec(
    'POST',
    '/appointments/external',
    'followup.plan',
    independent.extend({
      date,
      slot: name,
      targetId: id,
    }),
    ref,
    '录入未关联计划的独立预约',
  ),
  recordBookingReceipt: spec(
    'POST',
    '/appointments/{id}/external-receipts',
    'followup.plan',
    decision.extend({
      roundVersion: ref.shape.version,
      source: name,
      receiptType: z.enum(['CANCELLATION_NOTICE', 'ATTENDANCE_NOTICE', 'RETENTION_NOTICE']),
    }),
    ref,
    '登记已结轮次的外部协调回执',
  ),
  chooseBooking: spec(
    'POST',
    '/rounds/{id}/appointment-selection',
    'followup.plan',
    reason.extend({ appointmentId: id }),
    ref,
    '人工核实多条预约后选择本轮匹配',
  ),
  draftPlan: spec('POST', '/followup-plans/drafts', 'followup.plan', draft, ref, '暂存本轮计划'),
  editDraft: spec(
    'PATCH',
    '/rounds/{id}/draft',
    'followup.plan',
    draft.extend(expected.shape),
    ref,
    '编辑计划草稿',
  ),
  discardDraft: spec('POST', '/rounds/{id}/draft-discard', 'followup.plan', reason, ref, '废弃计划草稿'),
  confirmDraft: spec(
    'POST',
    '/rounds/{id}/plan-confirmation',
    'followup.plan',
    decision,
    ref,
    '确认计划草稿',
  ),
  publishPlan: spec(
    'POST',
    '/rounds/{id}/publications',
    'followup.plan',
    expected,
    ref,
    '发布当前有效计划',
  ),
  withdrawPlan: spec('POST', '/rounds/{id}/withdraw', 'followup.plan', reason, ref, '停止公开当前发布版本'),
  cancelRound: spec(
    'POST',
    '/rounds/{id}/cancellation',
    'followup.plan',
    reason.extend({
      feedback: text,
      booking: text,
      handover: text,
      materials: text,
    }),
    ref,
    '明确处置未结事项并取消安排',
  ),
  acknowledgePlan: spec(
    'POST',
    '/rounds/{id}/acknowledgements',
    'patient.self',
    expected.extend({ publicationId: id }),
    ref,
    '确认收到当前公开安排',
  ),
  inbox: spec(
    'GET',
    '/assignment-inbox',
    'followup.accept',
    z.strictObject({}),
    z.array(inbox),
    '待签收最小摘要',
  ),
  decline: spec('POST', '/followup-tasks/{id}/decline', 'followup.accept', reason, ref, '拒收退回值守'),
  examined: spec(
    'POST',
    '/followup-tasks/{id}/examination',
    'report.verifyMaterials',
    expected.extend({ date, hospital: name }),
    ref,
    '登记已完成检查，报告可后补',
  ),
  selectComparison: spec(
    'POST',
    '/rounds/{id}/comparison',
    'report.medicalReview',
    reason.extend({ versionId: id.nullable() }),
    ref,
    '选择本轮同目标对照原件，需发起核查权限',
  ),
  suggestNext: spec(
    'POST',
    '/rounds/{id}/next-suggestions',
    'report.medicalReview',
    decision.extend({ period, sourceVersionId: id }),
    ref,
    '据原文单独提交下一轮建议',
  ),
  confirmAndRegister: spec(
    'POST',
    '/audit-findings/{id}/registration',
    'audit.review',
    decision.extend({ plan: planInput, nurseId: id.nullable(), publish: z.boolean() }),
    ref,
    '核实候选、确认计划并原子登记任务',
  ),
  reviewCorrection: spec(
    'POST',
    '/audit-findings/{id}/correction-reviews',
    'followup.complete',
    decision.extend({ roundVersion: ref.shape.version, versionIds: z.array(id).min(2), result: text }),
    ref,
    '复核已结案依据的更正并确认公开结论',
  ),
  rerun: spec('POST', '/audit-jobs/{id}/rerun', 'audit.create', reason, ref, '显式授权按当前输入重新推理'),
}
export const httpApi = {
  ...api,
  ...extra,
  jobs: {
    ...api.jobs,
    input: api.jobs.input.extend({
      keyword: name.describe('仅与 reportResult 同用，按患者姓名、报告编号或本版原文搜索').optional(),
      reportResult: z
        .enum(['EMPTY', 'LOCATED', 'FAILED'])
        .describe('主管筛选当前原件与会诊的最近作业，分别为空提取、已提取候选或处理失败')
        .optional(),
    }),
  },
  round: {
    ...api.round,
    input: api.round.input.extend({ includeBookingChoices: z.literal('1').optional() }),
  },
  createPlan: {
    ...api.createPlan,
    input: api.createPlan.input.extend({ comment: text.optional() }),
  },
  next: {
    ...api.next,
    input: api.next.input.extend({
      registration: z.strictObject({ roundVersion: ref.shape.version }).optional(),
    }),
  },
  todos: spec(
    'GET',
    api.todos.path,
    'todo.read',
    api.todos.input.extend({ includeReportChecks: z.literal('1').optional() }),
    api.todos.output.extend({ reportChecks: z.array(reportCheck).max(5).optional() }),
    api.todos.summary,
    ['DOCTOR'],
  ),
  task: spec('GET', api.task.path, 'followup.read', api.task.input, api.task.output, api.task.summary, [
    'DOCTOR',
    'NURSE',
  ]),
  tasks: spec(
    'GET',
    api.tasks.path,
    'followup.read',
    api.tasks.input,
    api.tasks.output,
    api.tasks.summary,
    ['DOCTOR', 'NURSE'],
  ),
  imports: spec(
    'GET',
    '/imports',
    'session',
    api.imports.input,
    api.imports.output,
    '本人导入批次或脱敏技术汇总',
    ['DOCTOR', 'ADMIN'],
  ),
  import: spec(
    'POST',
    '/imports',
    'report.medicalReview',
    api.import.input,
    api.import.output,
    '导入本科主管档案业务数据',
    ['DOCTOR'],
  ),
  retryImport: spec(
    'POST',
    '/imports/{id}/retry',
    'report.medicalReview',
    api.retryImport.input,
    api.retryImport.output,
    '重新授权并重试本人的失败行',
    ['DOCTOR'],
  ),
}
export type HttpOperation = keyof typeof httpApi
export type HttpInput<K extends HttpOperation> = z.input<(typeof httpApi)[K]['input']>
export type HttpOutput<K extends HttpOperation> = z.output<(typeof httpApi)[K]['output']>
export type ById = {
  [K in HttpOperation]: (typeof httpApi)[K]['path'] extends `${string}{id}${string}` ? K : never
}[HttpOperation]
export type WithoutId = Exclude<HttpOperation, ById>
