import type { z } from 'zod'
import type { Role, Entity } from '@/contracts/base'
import type { User, Policy, Department, binding, Patient, Permission } from '@/contracts/access'
import type * as C from '@/contracts/clinical'
import type {
  Job,
  Finding,
  EvidenceReference,
  DocumentExtraction,
  TargetAssessment,
  PlanChangeCandidate,
} from '@/contracts/audit'
import type { Notification, AuditLog, Batch, Settings, importInput } from '@/contracts/operations'

export interface DB {
  users: User[]
  credentials: Record<string, string>
  sessions: Record<string, { userId: string; role: Role; expiresAt: string }>
  codes: Record<string, { code: string; until: number; sentAt: number }>
  departments: Department[]
  policies: Policy[]
  bindings: z.infer<typeof binding>[]
  bindingCodes: Record<string, string>
  patients: Patient[]
  responsibilities: z.infer<typeof C.responsibility>[]
  cases: z.infer<typeof C.caseSheet>[]
  caseVersions: z.infer<typeof C.caseVersion>[]
  publications: z.infer<typeof C.publication>[]
  receipts: z.infer<typeof C.receipt>[]
  reports: C.Report[]
  reportLinks: z.infer<typeof C.reportLink>[]
  reportVersions: C.ReportVersion[]
  supplements: z.infer<typeof C.supplementRelation>[]
  targets: C.Target[]
  rounds: C.Round[]
  plans: C.Plan[]
  recommendations: C.Recommendation[]
  tasks: C.Task[]
  appointments: C.Appointment[]
  assignments: z.infer<typeof C.assignment>[]
  changes: z.infer<typeof C.reschedule>[]
  handovers: C.Handover[]
  contacts: z.infer<typeof C.contact>[]
  feedback: C.Feedback[]
  requests: z.infer<typeof C.request>[]
  reviews: z.infer<typeof C.review>[]
  events: (z.infer<typeof C.timeline> & { roundId: string; public: boolean; permission?: Permission })[]
  jobs: Job[]
  findings: Finding[]
  evidence: EvidenceReference[]
  analyses: Record<
    string,
    {
      extractions: DocumentExtraction[]
      assessment: TargetAssessment
      changes: PlanChangeCandidate[]
      evidenceIds: string[]
    }
  >
  files: C.FileRecord[]
  fileData: Record<string, string>
  notices: Notification[]
  logs: AuditLog[]
  imports: Batch[]
  failedRows: Record<string, z.infer<typeof importInput>['rows']>
  settings: Settings
  idempotency: Record<string, { fingerprint: string; data: unknown; at: number }>
}
export type Row<K extends keyof DB> = DB[K] extends (infer U)[] ? U : never
export const uid = () => crypto.randomUUID()
export const now = () => new Date().toISOString()
export function record(at = now(), id: string = uid()): Entity {
  return { id, version: 1, createdAt: at, updatedAt: at }
}
export function touch<T extends Entity>(obj: T) {
  obj.updatedAt = now()
  obj.version += 1
  return obj
}
export function insert<T>(array: T[], item: T) {
  array.unshift(item)
  return item
}
export function reference(obj: Entity) {
  return { id: obj.id, version: obj.version }
}
export const find = <T extends { id: string }>(rows: T[], id: string | null | undefined) =>
  rows.find((row) => row.id === id)
export function requireRow<T extends { id: string }>(rows: T[], id: string | null | undefined): T {
  const row = find(rows, id)
  if (!row) throw new BusinessError(404, 'NOT_FOUND', '记录不存在或已移除')
  return row
}
export class BusinessError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fieldErrors: Record<string, string> = {},
  ) {
    super(message)
  }
}
export function ensure(
  condition: unknown,
  message: string,
  code = 'STATE_CONFLICT',
  status = 409,
): asserts condition {
  if (!condition) throw new BusinessError(status, code, message)
}
export function checkVersion(obj: Entity, expected: number | undefined) {
  ensure(obj.version === expected, '记录已更新，请刷新后重试', 'VERSION_CONFLICT')
}
export function allow(
  condition: unknown,
  message = '您没有执行此操作或访问此记录的权限',
): asserts condition {
  ensure(condition, message, 'FORBIDDEN', 403)
}
export function valid(condition: unknown, message: string): asserts condition {
  ensure(condition, message, 'VALIDATION_ERROR', 422)
}
