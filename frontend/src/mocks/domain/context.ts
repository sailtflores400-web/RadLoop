import { calendarDay } from '@/utils/period'
import type { Operation, Payload, Output } from '@/contracts/api'
import type { Me, Patient, Permission, User } from '@/contracts/access'
import type { Entity, Role, Query, Page } from '@/contracts/base'
import type { Task, Round } from '@/contracts/clinical'
import type { AuditLog } from '@/contracts/operations'
import { effectivePermissions } from '@/contracts/access'
import {
  allow,
  ensure,
  find,
  insert,
  now,
  record,
  requireRow,
  type DB,
  type Row,
} from '../repositories/schema'

export type Context = { db: DB; me: Me; token: string; requestId: string; fileBase64?: string }
export type Handlers<K extends Operation> = {
  [P in K]: (ctx: Context, body: Payload<P>, id: string) => Output<P>
}
export function currentUser(db: DB, user: User, role: Role, expiresAt: string): Me {
  const policy = requireRow(db.policies, role)
  const permissions = effectivePermissions(role, [...policy.permissions, ...user.grants], user.denials)
  const patientId =
    role === 'PATIENT' ? (db.bindings.find((b) => b.userId === user.id)?.patientId ?? null) : null
  const managedDepartments =
    role === 'DOCTOR' || role === 'NURSE'
      ? [
          ...new Set([
            ...user.managedDepartments,
            ...db.departments
              .filter((d) => d.id === user.departmentId && d.managerIds.includes(user.id))
              .map((d) => d.id),
          ]),
        ]
      : []
  const dutyDepartments =
    role === 'NURSE'
      ? db.departments
          .filter((d) => d.dutyIds.includes(user.id) && user.departmentId === d.id)
          .map((d) => d.id)
      : []
  return {
    ...user,
    managedDepartments,
    dutyDepartments,
    permissions,
    role,
    scope: policy.scope,
    patientId,
    expiresAt,
  }
}
export function sessionUser(db: DB, token: string) {
  const session = db.sessions[token]
  ensure(session && session.expiresAt > now(), '会话已过期，请重新登录', 'SESSION_EXPIRED', 401)
  const user = find(db.users, session.userId)
  ensure(
    user?.enabled && user.roles.includes(session.role),
    '账号已停用或授权已失效',
    'SESSION_REVOKED',
    401,
  )
  return currentUser(db, user, session.role, session.expiresAt)
}
export function can(ctx: Context, perm: Permission) {
  allow(ctx.me.permissions.includes(perm))
}
export function inDepartment(me: Me, departmentId: string) {
  return (
    (me.scope === 'DEPARTMENT' && departmentId === me.departmentId) ||
    me.managedDepartments.includes(departmentId)
  )
}
export function taskAllowed(me: Me, t: Task) {
  return (
    me.role === 'NURSE' &&
    (inDepartment(me, t.departmentId) ||
      (me.departmentId === t.departmentId &&
        (t.ownerId === me.id || (!t.ownerId && t.assignedId === me.id))))
  )
}
export function patientAllowed({ db, me }: Context, p: Patient) {
  if (me.role === 'PATIENT') return me.patientId === p.id
  if (me.role === 'ADMIN') return false
  if (inDepartment(me, p.departmentId)) return true
  if (me.role === 'DOCTOR') return me.id === p.doctorId
  return db.tasks.some((t) => t.patientId === p.id && taskAllowed(me, t))
}
export function accessPatient(ctx: Context, id: string) {
  const p = requireRow(ctx.db.patients, id)
  allow(patientAllowed(ctx, p))
  return p
}
export function roundAllowed(ctx: Context, r: Round) {
  const { me, db } = ctx
  if (me.role === 'NURSE') return db.tasks.some((t) => t.roundId === r.id && taskAllowed(me, t))
  return (
    patientAllowed(ctx, requireRow(db.patients, r.patientId)) &&
    (me.role !== 'PATIENT' || db.plans.some((p) => p.roundId === r.id && p.status === 'ACTIVE'))
  )
}
export function accessRound(ctx: Context, id: string) {
  const r = requireRow(ctx.db.rounds, id)
  allow(roundAllowed(ctx, r))
  return r
}
export function accessTask(ctx: Context, id: string, owner = false) {
  const t = requireRow(ctx.db.tasks, id)
  accessRound(ctx, t.roundId)
  if (owner) allow(t.ownerId === ctx.me.id && ctx.me.role === 'NURSE', '仅当前责任护士可操作')
  return t
}
export function doctorPatient(ctx: Context, id: string) {
  allow(ctx.me.role === 'DOCTOR')
  return accessPatient(ctx, id)
}
export function log(
  ctx: Context,
  action: string,
  resource = '',
  category: AuditLog['category'] = 'CLINICAL',
  details = '',
) {
  const { me, db, requestId } = ctx
  insert(db.logs, {
    ...record(),
    actorId: me.id,
    actor: me.name,
    role: me.role,
    action,
    resource,
    category,
    requestId,
    details,
  })
}
export function notify(
  db: DB,
  userId: string | null,
  role: Role,
  title: string,
  content: string,
  route: string,
  kind = '业务通知',
) {
  if (!userId || (!db.settings.notifications && kind === '工作提醒')) return
  insert(db.notices, { ...record(), userId, role, title, content, route, kind, readAt: null })
}
export function toPatient(db: DB, patientId: string, title: string, content: string, route: string) {
  for (const b of db.bindings.filter((b) => b.patientId === patientId))
    notify(db, b.userId, 'PATIENT', title, content, route, '医护通知')
}
export function event(
  ctx: Context,
  roundId: string,
  title: string,
  description = '',
  isPublic = false,
  permission?: Permission,
) {
  insert(ctx.db.events, {
    roundId,
    actor: ctx.me.name,
    at: now(),
    title,
    description,
    public: isPublic,
    permission,
  })
}
export function paginate<T>(rows: T[], q: Query): Page<T> {
  const page = q.page ?? 1,
    pageSize = q.pageSize ?? 20
  return { items: rows.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total: rows.length }
}
export function matches(q: Query, ...values: (string | undefined | null)[]) {
  return !q.keyword || values.some((v) => v?.toLowerCase().includes(q.keyword!.toLowerCase()))
}
export function filters(
  q: Query,
  row: Partial<Entity> & { status?: string; patientId?: string; roundId?: string | null },
  kind?: string,
  at = row.createdAt,
) {
  return (
    (!q.status || row.status === q.status) &&
    (!q.kind || kind === q.kind) &&
    (!q.patientId || row.patientId === q.patientId) &&
    (!q.roundId || row.roundId === q.roundId) &&
    (!q.from || (!!at && calendarDay(at) >= q.from)) &&
    (!q.to || (!!at && calendarDay(at) <= q.to))
  )
}
export function validNurse(db: DB, id: string, deptId: string) {
  const user = requireRow(db.users, id)
  ensure(
    user.enabled && user.roles.includes('NURSE') && user.departmentId === deptId,
    '请选择本科室在职护士',
  )
  return user
}
export function myFeedback(ctx: Context, f: Row<'feedback'>) {
  const task = requireRow(ctx.db.tasks, f.taskId)
  return ctx.me.role === 'NURSE'
    ? task.ownerId === ctx.me.id
    : patientAllowed(ctx, requireRow(ctx.db.patients, f.patientId))
}
