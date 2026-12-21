import { z } from 'zod'
import { id, text, note, name, time, entity, role } from './base'
import { caseView, appointmentView, feedback, roundView } from './clinical'
export const notification = z.strictObject({
  ...entity,
  userId: id,
  role,
  kind: name,
  title: name,
  content: z.string().min(1),
  route: note,
  readAt: time.nullable(),
})
export const auditLog = z.strictObject({
  ...entity,
  actorId: id,
  actor: name,
  role,
  action: name,
  resource: note,
  category: z.enum(['ACCOUNT', 'PERMISSION', 'CLINICAL', 'AI', 'SYSTEM', 'ERROR']),
  requestId: id,
  details: note,
})
export const todo = z.strictObject({
  id: z.string(),
  title: z.string().min(1),
  kind: name,
  detail: z.string(),
  route: note,
  at: time,
  priority: z.enum(['HIGH', 'NORMAL', 'LOW']),
})
export const metric = z.strictObject({ label: name, value: z.number(), unit: note, route: note })
export const series = z.strictObject({ label: name, value: z.number() })
export const departmentStats = z.strictObject({
  id,
  name,
  staff: z.number(),
  patients: z.number(),
  tasks: z.number(),
  unassigned: z.number(),
  pending: z.number(),
  overdue: z.number(),
  review: z.number(),
  completed: z.number(),
})
export const dashboard = z.strictObject({
  metrics: z.array(metric),
  todos: z.array(todo),
  cases: z.array(caseView),
  rounds: z.array(roundView),
  appointments: z.array(appointmentView),
  feedback: z.array(feedback),
  taskStats: z.array(series),
  caseStats: z.array(series),
  anomalyStats: z.array(series),
  trend: z.array(series),
  departments: z.array(departmentStats),
  logs: z.array(auditLog),
  aiEnabled: z.boolean(),
})
const count = z.number().int().nonnegative()
export const monitor = z.strictObject({
  activity: z
    .strictObject({
      jobs: count,
      attempts: count,
      sent: count,
      responses: count,
      modelReplies: count,
      unknown: count,
      succeeded: count,
      failed: count,
      retries: count,
      reconciliations: count,
      reconcileFailed: count,
      issues: count,
      decisions: count,
    })
    .optional(),
  configuration: z
    .strictObject({
      provider: name,
      protocol: z.enum(['contract', 'sglang']).nullable().optional(),
      modelStatus: z.enum(['READY', 'UNAVAILABLE', 'MODEL_MISMATCH', 'UNVERIFIED']).nullable().optional(),
      enabled: z.boolean(),
      workerOnline: z.boolean(),
      timeout: z.number(),
      retries: z.number(),
      concurrency: z.number(),
      maxInput: z.number(),
      maxOutput: z.number(),
      prompt: name.nullable(),
    })
    .optional(),
  services: z.array(
    z.strictObject({
      name,
      description: text,
      status: z
        .enum(['ONLINE', 'OFFLINE', 'DEGRADED', 'NO_RECENT_RESULT', 'INACTIVE'])
        .describe('无近期结果时生成能力待验证。未启用、不可用和异常分别展示。'),
    }),
  ),
  resources: z.array(series),
  throughput: z.array(series),
  latency: z.array(series),
  compare: z.array(series),
  model: name,
  device: name,
  gpu: z.array(series),
  incidents: z.array(text),
  metrics: z.array(metric),
  queue: z.array(series),
})
export const settings = z.strictObject({
  ...entity,
  hospital: name,
  contact: name,
  sessionMinutes: z.number().int().min(5).max(1440),
  reminderDays: z.number().int().min(0).max(90),
  notifications: z.boolean(),
  maxFileMB: z.number().int().min(1).max(20),
  aiEnabled: z.boolean(),
  model: name,
})
export const batch = z.strictObject({
  ...entity,
  source: z.enum(['REPORT', 'CONSULT', 'APPOINTMENT', 'LEDGER']),
  fileName: name,
  coverage: note,
  status: z.enum(['SUCCEEDED', 'PARTIAL_FAILED', 'FAILED']),
  count: z.number().int(),
  errors: z.array(text),
  retryOf: id.nullable(),
  canRetry: z
    .boolean()
    .describe('本人有重试权限，本批有失败行且未生成重试批次。提交时仍逐行核验授权。')
    .optional(),
})
// Preserve the CSV cell contents, including missing or malformed field values.
// Source-specific requirements are checked per row so partial success is meaningful.
export const importRow = z
  .strictObject({
    number: z.string().describe('档案编号，所有来源必填'),
    roundId: z.string().describe('任务台账必填，独立预约可用目标标识'),
    targetIdentifier: z.string().describe('档案页展示的 T- 目标标识，禁止按名称或部位匹配'),
    parentCode: z.string().describe('关联的原始报告编号，须同时指定 parentVersion'),
    parentVersion: z.string().describe('签发时所引原件版本号，服务端核对当前版本'),
    code: z.string().describe('报告、会诊编号'),
    exam: z.string().describe('报告、会诊检查项目'),
    date: z.string().describe('报告检查日期或预约日 YYYY-MM-DD'),
    content: z.string().describe('报告、会诊全文'),
    signedAt: z.string().describe('签发时间，可留空，已知时需包含时区'),
    hospital: z.string().describe('医院名称'),
    confirmed: z.string().describe('会诊是否已确认。仅 true 表示正式确认，留空视为未确认'),
    slot: z.string().describe('预约时段'),
  })
  .partial()
export type ImportRow = z.infer<typeof importRow>
export const importColumns = {
  REPORT: ['number', 'code', 'exam', 'date', 'content', 'hospital', 'roundId', 'signedAt'],
  CONSULT: ['number', 'code', 'exam', 'date', 'content', 'hospital', 'roundId', 'confirmed', 'signedAt'],
  APPOINTMENT: ['number', 'roundId', 'date', 'slot', 'hospital'],
  LEDGER: ['number', 'roundId'],
} satisfies Record<z.infer<typeof batch.shape.source>, (keyof ImportRow)[]>
export const phase2ImportColumns = {
  REPORT: [...importColumns.REPORT, 'targetIdentifier'],
  CONSULT: [...importColumns.CONSULT, 'targetIdentifier', 'parentCode', 'parentVersion'],
  APPOINTMENT: [...importColumns.APPOINTMENT, 'targetIdentifier', 'code', 'exam'],
  LEDGER: importColumns.LEDGER,
} satisfies Record<z.infer<typeof batch.shape.source>, (keyof ImportRow)[]>
export const importInput = z.strictObject({
  source: batch.shape.source,
  fileName: name,
  rows: z.array(importRow).min(1).max(500),
})
export type Notification = z.infer<typeof notification>
export type AuditLog = z.infer<typeof auditLog>
export type Dashboard = z.infer<typeof dashboard>
export type Monitor = z.infer<typeof monitor>
export type Metric = z.infer<typeof metric>
export type Series = z.infer<typeof series>
export type Todo = z.infer<typeof todo>
export type Settings = z.infer<typeof settings>
export type Batch = z.infer<typeof batch>
