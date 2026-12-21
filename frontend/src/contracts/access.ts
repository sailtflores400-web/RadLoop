import { z } from 'zod'
import { id, entity, role, name, phone, otp, roles, type Role } from './base'
export const staff = ['DOCTOR', 'NURSE'] as const
export const permissions = {
  'home.read': '工作台首页',
  'profile.read': '个人中心',
  'patient.read': '患者管理',
  'patient.transfer': '变更主管医生',
  'caseSheet.read': '查看病例单',
  'caseSheet.create': '新建及编辑病例单',
  'caseSheet.publish': '发布及撤回病例单',
  'caseSheet.correct': '更正病例单',
  'followup.read': '随访管理',
  'followup.plan': '确认医疗计划',
  'followup.register': '登记任务',
  'followup.assign': '任务分派',
  'followup.accept': '签收任务',
  'followup.duty': '科室值守催办',
  'followup.complete': '确认本轮完成',
  'appointment.read': '预约记录',
  'appointment.manage': '预约管理',
  'report.read': '检查报告',
  'report.verifyMaterials': '材料核对',
  'report.medicalReview': '医疗审核',
  'contact.create': '回访与提醒',
  'feedback.manage': '患者反馈',
  'handover.read': '任务交接',
  'handover.accept': '交接处置',
  'audit.read': '智能核查',
  'audit.create': '发起核查',
  'audit.review': '核查处置',
  'assistant.read': '智能助手',
  'todo.read': '待办事项',
  'statistics.read': '数据统计',
  'log.read': '操作记录',
  'message.read': '消息通知',
  'patient.self': '患者自助服务',
  'admin.user.manage': '用户管理',
  'admin.department.manage': '科室管理',
  'admin.permission.manage': '角色权限',
  'admin.supervise': '业务监管',
  'admin.import': '数据管理',
  'admin.jobs': 'AI 推理中心',
  'admin.system.read': '系统监控',
  'admin.audit': '审计日志',
  'admin.settings': '系统设置',
} as const
export type Permission = keyof typeof permissions
export const permission = z.enum(Object.keys(permissions) as [Permission, ...Permission[]])
const common: Permission[] = ['home.read', 'profile.read', 'message.read']
const medical: Permission[] = [
  ...common,
  'log.read',
  'patient.read',
  'followup.read',
  'appointment.read',
  'report.read',
  'caseSheet.read',
]
export const ceilings: Record<Role, Permission[]> = {
  DOCTOR: [
    ...medical,
    'patient.transfer',
    'caseSheet.create',
    'caseSheet.publish',
    'caseSheet.correct',
    'followup.plan',
    'followup.register',
    'followup.assign',
    'followup.complete',
    'report.medicalReview',
    'audit.read',
    'audit.create',
    'audit.review',
    'todo.read',
    'statistics.read',
    'feedback.manage',
  ],
  NURSE: [
    ...medical,
    'followup.duty',
    'followup.accept',
    'appointment.manage',
    'report.verifyMaterials',
    'contact.create',
    'feedback.manage',
    'handover.read',
    'handover.accept',
    'assistant.read',
  ],
  PATIENT: [
    ...common,
    'patient.self',
    'caseSheet.read',
    'followup.read',
    'report.read',
    'appointment.read',
  ],
  ADMIN: [...common, ...permission.options.filter((k) => k.startsWith('admin.'))],
}
// Operation grants cannot restore read access that was explicitly removed.
export const dependencies: Partial<Record<Permission, Permission[]>> = {
  'patient.transfer': ['patient.read'],
  'caseSheet.create': ['caseSheet.read', 'patient.read'],
  'caseSheet.publish': ['caseSheet.read'],
  'caseSheet.correct': ['caseSheet.read', 'patient.read'],
  'followup.plan': ['followup.read', 'patient.read'],
  'followup.register': ['followup.read'],
  'followup.assign': ['followup.read'],
  'followup.accept': ['followup.read'],
  'followup.duty': ['followup.read'],
  'followup.complete': ['report.medicalReview'],
  'report.medicalReview': ['report.read', 'followup.read'],
  'report.verifyMaterials': ['report.read', 'followup.read'],
  'appointment.manage': ['appointment.read', 'followup.read'],
  'contact.create': ['followup.read'],
  'handover.accept': ['handover.read', 'followup.read'],
  'audit.read': ['report.read', 'followup.read'],
  'audit.create': ['audit.read'],
  'audit.review': ['audit.read', 'report.medicalReview'],
}
// Shared with the server via the contract. Coverage adds one permission to
// the ones needed for ordinary assignment in the same department.
export const staffRequirements: Record<
  (typeof staff)[number],
  { required: Permission[]; coverage: Permission }
> = {
  DOCTOR: {
    required: [
      'patient.read',
      'followup.plan',
      'followup.register',
      'followup.complete',
      'followup.assign',
      'audit.review',
      'feedback.manage',
      'appointment.read',
    ],
    coverage: 'patient.transfer',
  },
  NURSE: {
    required: [
      'followup.accept',
      'appointment.manage',
      'contact.create',
      'report.verifyMaterials',
      'feedback.manage',
      'handover.accept',
    ],
    coverage: 'followup.duty',
  },
}
export function hasCoveragePermissions(role: (typeof staff)[number], effective: Permission[]) {
  const { required, coverage } = staffRequirements[role]
  return effective.includes(coverage) && required.every((p) => effective.includes(p))
}
export function effectivePermissions(role: Role, items: Permission[], denied: Permission[] = []) {
  const allowed = new Set(items.filter((p) => ceilings[role].includes(p) && !denied.includes(p)))
  let changed = true
  while (changed) {
    changed = false
    for (const p of allowed)
      if (dependencies[p]?.some((k) => !allowed.has(k))) {
        allowed.delete(p)
        changed = true
      }
  }
  return [...allowed]
}
export const scope = z.enum(['SELF', 'PATIENTS', 'TASKS', 'DEPARTMENT', 'ORGANIZATION'])
export const policy = z.strictObject({ ...entity, role, permissions: z.array(permission), scope })
export const department = z.strictObject({
  ...entity,
  name,
  code: name,
  managerIds: z.array(id),
  dutyIds: z.array(id),
  parentId: id.nullable(),
})
export const accountRecord = z.strictObject({
  ...entity,
  account: name,
  name,
  phone: phone.nullable(),
  enabled: z.boolean(),
  forceChange: z.boolean(),
})
const staffAuthorizations = {
  grants: z.array(permission),
  denials: z.array(permission),
  managedDepartments: z.array(id),
}
const employeeRoles = z.array(z.enum(['DOCTOR', 'NURSE', 'ADMIN'])).min(1)
export const employeeProfile = z.strictObject({
  ...entity,
  userId: id,
  departmentId: id,
  roles: employeeRoles,
  ...staffAuthorizations,
})
export const user = accountRecord.extend({
  employeeId: id.nullable(),
  roles: z.array(role).nonempty(),
  departmentId: id.nullable(),
  departmentName: name.nullable(),
  ...staffAuthorizations,
})
export const me = user.extend({
  role,
  permissions: z.array(permission),
  scope,
  dutyDepartments: z.array(id),
  patientId: id.nullable(),
  expiresAt: z.iso.datetime({ offset: true }),
})
export const staffRef = z.strictObject({
  id,
  name,
  departmentId: id,
  departmentName: name,
  roles: z.array(role),
})
export const departmentOption = department.pick({ id: true, name: true })
export const departmentMember = staffRef.extend({
  account: name,
  enabled: z.boolean(),
  coverageRoles: z
    .array(z.enum(['DOCTOR', 'NURSE']))
    .optional()
    .describe('当前可在本科室承担协调或值守的身份，保存时重新核实'),
})
export type DepartmentMember = z.infer<typeof departmentMember>
export type DepartmentOption = z.infer<typeof departmentOption>
export const patientRef = z.strictObject({
  id,
  name,
  number: name,
  sex: z.enum(['男', '女']),
  age: z.number().int().nonnegative(),
  doctorId: id,
  doctorName: name,
  departmentId: id,
  departmentName: name,
})
export const patient = patientRef.extend({
  ...entity,
  phone,
  allergies: z.string(),
  notes: z.string(),
  nurseNames: z.array(name),
  ledger: z.enum(['AVAILABLE', 'UNAVAILABLE', 'PARTIAL']),
  coverage: z.boolean(),
})
export const binding = z.strictObject({ ...entity, userId: id, patientId: id })
export const demoInfo = z.strictObject({
  accounts: z.array(z.strictObject({ label: name, account: name, password: name, role })),
  binding: z.strictObject({ name, number: name, code: name }),
  newPhone: phone,
})
export const loginResponse = z.strictObject({ token: name, expiresAt: z.iso.datetime({ offset: true }) })
export const employeeInput = z.strictObject({
  name,
  phone: phone.nullable(),
  departmentId: id,
  roles: employeeRoles,
})
export const loginInput = z.discriminatedUnion('method', [
  z.strictObject({
    method: z.literal('PASSWORD'),
    account: name,
    password: z.string().min(1),
    role: z.enum(roles).optional(),
  }),
  z.strictObject({ method: z.literal('SMS'), phone, code: otp }),
])
export type EmployeeProfile = z.infer<typeof employeeProfile>
export type AccountRecord = z.infer<typeof accountRecord>
export type User = z.infer<typeof user>
export type Me = z.infer<typeof me>
export type Patient = z.infer<typeof patient>
export type PatientRef = z.infer<typeof patientRef>
export type Department = z.infer<typeof department>
export type Policy = z.infer<typeof policy>
export type StaffRef = z.infer<typeof staffRef>
export type Login = z.infer<typeof loginInput>
