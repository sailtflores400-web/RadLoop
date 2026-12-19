import { z } from 'zod'
import { query, roles } from './base'
import {
  caseSheet,
  receipt,
  round,
  task,
  appointment,
  reportKind,
  report,
  reschedule,
  contact,
  feedback,
  handover,
  recommendation,
} from './clinical'
import { job, finding } from './audit'
import { auditLog, batch, todo } from './operations'
import { patient } from './access'

const { page, pageSize, keyword, departmentId, patientId, roundId, from, to } = query.shape
const paging = { page, pageSize }
const searchable = { ...paging, keyword }
const byDate = { from, to }
const clinical = { ...searchable, ...byDate, patientId, roundId }
function choice(values: string[], description: string) {
  return z
    .string()
    .refine((value) => values.includes(value), '筛选值不在允许范围内')
    .meta({ enum: values, description })
    .optional()
}
const reports = z.strictObject({
  ...clinical,
  kind: choice(reportKind.options, '报告类型'),
  status: choice(report.shape.status.options, '材料状态'),
})

// List query parameters are allow-listed per resource, including business-derived filters.
export const listInputs = {
  '/users': z.strictObject({
    ...searchable,
    departmentId,
    kind: choice([...roles], '授权身份'),
    status: choice(['ENABLED', 'DISABLED'], '账号状态'),
  }),
  '/staff': z.strictObject({ ...searchable, kind: choice(['DOCTOR', 'NURSE', 'ADMIN'], '人员身份') }),
  '/departments': z.strictObject(searchable),
  '/imports': z.strictObject({
    ...searchable,
    status: choice(batch.shape.status.options, '导入状态'),
    kind: choice(batch.shape.source.options, '数据来源'),
  }),
  '/patients': z.strictObject({
    ...searchable,
    departmentId,
    status: choice(patient.shape.ledger.options, '台账可用性'),
    kind: choice(['男', '女'], '性别'),
  }),
  '/followup-targets': z.strictObject({ ...searchable, patientId }),
  '/case-sheets': z.strictObject({
    ...searchable,
    ...byDate,
    patientId,
    status: choice(caseSheet.shape.status.options, '发布状态'),
    kind: choice(receipt.shape.status.options, '患者接收状态'),
  }),
  '/documents': reports,
  '/reports': reports,
  '/rounds': z.strictObject({
    ...clinical,
    status: choice(round.shape.status.options, '轮次状态'),
    kind: choice(
      [...task.shape.status.options, 'UNREGISTERED', 'OVERDUE', 'LIVE'],
      '按任务状态、未登记、逾期或全部有效执行任务筛选',
    ),
  }),
  '/duty-queue': z.strictObject({
    ...searchable,
    status: choice(['PENDING_ASSIGNMENT', 'PENDING_ACCEPTANCE'], '值守事项阶段'),
  }),
  '/followup-tasks': z.strictObject({
    ...clinical,
    status: choice(task.shape.status.options, '执行状态'),
    kind: choice(
      ['SUPPLEMENT', 'OVERDUE', 'UNCONTACTED', 'AWAITING_EXAM'],
      '独立筛选补证、逾期、待联系和待复查',
    ),
  }),
  '/appointments': z.strictObject({
    ...clinical,
    status: choice(appointment.shape.status.options, '预约状态'),
  }),
  '/reschedule-requests': z.strictObject({
    ...searchable,
    ...byDate,
    patientId,
    status: choice(reschedule.shape.status.options, '改期审批状态'),
  }),
  '/contacts': z.strictObject({ ...clinical, kind: choice(contact.shape.kind.options, '回访类型') }),
  '/feedback': z.strictObject({
    ...clinical,
    status: choice(feedback.shape.status.options, '反馈处理状态'),
  }),
  '/handover-requests': z.strictObject({
    ...searchable,
    ...byDate,
    status: choice(handover.shape.status.options, '交接状态'),
    kind: choice(['IN', 'OUT', 'DONE'], '待接收、已发起或已处理'),
  }),
  '/audit-jobs': z.strictObject({
    ...paging,
    ...byDate,
    patientId,
    status: choice(job.shape.status.options, '推理任务状态'),
    kind: choice(job.shape.scope.options, '核查范围'),
  }),
  '/audit-findings': z.strictObject({
    ...clinical,
    status: choice(finding.shape.status.options, '核查事项状态'),
    kind: choice(finding.shape.kind.options, '问题类型'),
  }),
  '/recommendations': z.strictObject({
    ...paging,
    ...byDate,
    patientId,
    roundId,
    status: choice(recommendation.shape.status.options, '候选建议状态'),
  }),
  '/todos': z.strictObject({
    ...searchable,
    status: choice(todo.shape.priority.options, '优先级'),
    kind: query.shape.kind,
  }),
  '/notifications': z.strictObject({
    ...searchable,
    ...byDate,
    status: choice(['READ', 'UNREAD'], '阅读状态'),
    kind: query.shape.kind,
  }),
  '/audit-logs': z.strictObject({
    ...searchable,
    ...byDate,
    kind: choice(auditLog.shape.category.options, '审计分类'),
  }),
}
