import { z } from 'zod'
export const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)
// Source text must preserve leading whitespace, line breaks and code-point positions.
const unicodeText = z.string().refine((value) => !/[\u0000\ud800-\udfff]/u.test(value), '含无效字符')
export const verbatim = unicodeText.min(1).max(5000).regex(/\S/, '请填写完整原文')
export const text = unicodeText.trim().min(1, '请填写此项').max(5000)
export const name = unicodeText.trim().min(1, '请填写此项').max(80)
export const note = unicodeText.trim().max(5000)
export const time = z.iso.datetime({ offset: true })
export const date = z.iso.date()
export const version = z.number().int().positive()
export const entity = { id, version, createdAt: time, updatedAt: time }
export const expected = z.strictObject({ expectedVersion: version })
export const reason = expected.extend({ reason: text })
export const ref = z.strictObject({ id, version })
export const result = z.strictObject({ message: text })
export const errorSchema = z.strictObject({
  code: z.string(),
  message: z.string(),
  requestId: z.string(),
  fieldErrors: z.record(z.string(), z.string()),
})
export const query = z.strictObject({
  page: z.coerce.number<number>().int().min(1).optional(),
  pageSize: z.coerce.number<number>().int().min(1).max(200).optional(),
  keyword: note.optional(),
  status: name.optional(),
  patientId: id.optional(),
  departmentId: id.optional(),
  roundId: id.optional(),
  kind: name.optional(),
  from: date.optional(),
  to: date.optional(),
})
export const page = <T extends z.ZodType>(item: T) =>
  z.strictObject({
    items: z.array(item),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
  })
export type Query = z.infer<typeof query>
export type Page<T> = { items: T[]; total: number; page: number; pageSize: number }
export type Entity = { [K in keyof typeof entity]: z.infer<(typeof entity)[K]> }
export const period = z.discriminatedUnion('precision', [
  z.strictObject({
    precision: z.literal('MONTH'),
    month: z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/),
  }),
  z.strictObject({ precision: z.literal('DAY'), date }),
  z
    .strictObject({ precision: z.literal('RANGE'), start: date, end: date })
    .refine((v) => v.start <= v.end, '结束日期必须晚于或等于开始日期'),
])
export type Period = z.infer<typeof period>
export const roles = ['DOCTOR', 'NURSE', 'PATIENT', 'ADMIN'] as const
export const role = z.enum(roles)
export type Role = z.infer<typeof role>
export const roleNames: Record<Role, string> = {
  DOCTOR: '医生',
  NURSE: '护士',
  ADMIN: '管理员',
  PATIENT: '患者',
}
export const phone = z.string().regex(/^1[3-9]\d{9}$/, '请输入正确的 11 位手机号')
export const password = z.string().min(8, '密码至少 8 位').max(64)
export const otp = z.string().regex(/^\d{6}$/, '验证码应为 6 位数字')
