import { ceilings, staff, hasCoveragePermissions, type User } from '@/contracts/access'
import type { Role } from '@/contracts/base'
import { demoInfo, samples } from '../fixtures/seed'
import {
  allow,
  ensure,
  insert,
  record,
  reference,
  requireRow,
  touch,
  uid,
  valid,
  type DB,
} from '../repositories/schema'
import { currentUser, log, matches, notify, paginate, type Context, type Handlers } from './context'
function issue(ctx: Context, user: User, role: Role) {
  const { db } = ctx
  allow(user.enabled, '账号已停用，请联系管理员')
  allow(user.roles.includes(role), '账号未授权此身份')
  const token = uid()
  const expiresAt = new Date(Date.now() + db.settings.sessionMinutes * 60000).toISOString()
  db.sessions[token] = { userId: user.id, role, expiresAt }
  log({ ...ctx, me: currentUser(db, user, role, expiresAt) }, '登录系统', user.id, 'ACCOUNT')
  return { token, expiresAt }
}
function verifyCode(db: DB, phone: string, code: string) {
  const entry = db.codes[phone]
  ensure(entry && entry.until > Date.now() && entry.code === code, '验证码错误或已过期', 'INVALID_OTP', 422)
  delete db.codes[phone]
}
function revoke(db: DB, userId: string, except = '') {
  for (const [token, s] of Object.entries(db.sessions))
    if (s.userId === userId && token !== except) delete db.sessions[token]
}
function uniquePhone(db: DB, phone: string | null, id?: string) {
  ensure(
    !phone || !db.users.some((u) => u.phone === phone && u.id !== id),
    '手机号已被使用',
    'PHONE_EXISTS',
  )
}
export const authHandlers: Handlers<
  | 'demo'
  | 'samples'
  | 'login'
  | 'sendCode'
  | 'registerPatient'
  | 'me'
  | 'switchRole'
  | 'changePassword'
  | 'logout'
  | 'bind'
  | 'updateProfile'
> = {
  demo: () => demoInfo,
  samples: () => samples,
  login(ctx, b) {
    const { db } = ctx
    if (b.method === 'SMS') {
      verifyCode(db, b.phone, b.code)
      const user = db.users.find((u) => u.phone === b.phone && u.roles.includes('PATIENT'))
      ensure(user, '该手机号尚未注册，请先注册', 'UNREGISTERED', 422)
      return issue(ctx, user, 'PATIENT')
    }
    const u = db.users.find((u) => u.account === b.account)
    ensure(u && db.credentials[u.id] === b.password, '账号或密码错误', 'BAD_CREDENTIALS', 401)
    return issue(ctx, u, b.role ?? u.roles[0])
  },
  sendCode({ db }, b) {
    const last = db.codes[b.phone]
    ensure(!last || Date.now() - last.sentAt >= 60000, '验证码已发送，请稍后再试', 'OTP_RATE_LIMITED', 429)
    const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000))
    db.codes[b.phone] = { code, until: Date.now() + 300000, sentAt: Date.now() }
    return { expiresIn: 300, retryAfter: 60, demoCode: code }
  },
  registerPatient(ctx, b) {
    const { db } = ctx
    verifyCode(db, b.phone, b.code)
    uniquePhone(db, b.phone)
    ensure(!db.users.some((u) => u.account === b.phone), '账号已存在')
    const u = insert(db.users, {
      ...record(),
      employeeId: null,
      account: b.phone,
      phone: b.phone,
      name: b.name,
      roles: ['PATIENT'],
      enabled: true,
      departmentId: null,
      departmentName: null,
      forceChange: false,
      grants: [],
      denials: [],
      managedDepartments: [],
    })
    return issue(ctx, u, 'PATIENT')
  },
  bind(ctx, b) {
    const { db, me } = ctx
    ensure(!me.patientId, '当前账号已有绑定档案')
    const p = db.patients.find(
      (x) => x.number === b.number && x.name === b.name && db.bindingCodes[x.id] === b.code,
    )
    valid(p && me.name === p.name, '姓名、档案编号或绑定码不匹配，请核实医院签发的信息')
    const binding = insert(db.bindings, { ...record(), patientId: p.id, userId: me.id })
    log(ctx, '绑定患者档案', binding.id, 'ACCOUNT')
    notify(db, me.id, 'PATIENT', '档案绑定成功', '可以查看已发布的病例单和随访安排。', '/patient')
    return binding
  },
  me: (ctx) => ctx.me,
  logout(ctx) {
    delete ctx.db.sessions[ctx.token]
    log(ctx, '退出登录', ctx.me.id, 'ACCOUNT')
    return { message: '已退出登录' }
  },
  switchRole(ctx, b) {
    const u = requireRow(ctx.db.users, ctx.me.id)
    allow(u.roles.includes(b.role))
    delete ctx.db.sessions[ctx.token]
    return issue(ctx, u, b.role)
  },
  changePassword(ctx, b) {
    const { db, me } = ctx
    const u = requireRow(db.users, me.id)
    ensure(u.version === b.expectedVersion, '账号信息已变动，请刷新', 'VERSION_CONFLICT')
    valid(db.credentials[u.id] === b.currentPassword, '原密码错误')
    valid(b.newPassword !== b.currentPassword, '新密码不能与原密码相同')
    db.credentials[u.id] = b.newPassword
    u.forceChange = false
    touch(u)
    revoke(db, u.id, ctx.token)
    log(ctx, '修改密码', u.id, 'ACCOUNT')
    return { message: '密码已更新' }
  },
  updateProfile(ctx, b) {
    const { db, me } = ctx
    const u = requireRow(db.users, me.id)
    ensure(u.version === b.expectedVersion, '账号信息已变动，请刷新', 'VERSION_CONFLICT')
    allow(me.role !== 'PATIENT', '患者手机号需在医院核实后修改')
    uniquePhone(db, b.phone, u.id)
    u.phone = b.phone
    log(ctx, '更新个人资料', me.id, 'ACCOUNT')
    return reference(touch(u))
  },
}
function validateStaff(db: DB, phone: string | null, departmentId: string, roles: Role[], id?: string) {
  uniquePhone(db, phone, id)
  valid(new Set(roles).size === roles.length, '授权身份重复')
  valid(!roles.includes('ADMIN') || roles.length === 1, '管理员不得兼任医疗身份')
  return requireRow(db.departments, departmentId)
}
function coverageRoles(db: DB, u: User) {
  return staff.filter((role) => {
    if (!u.enabled || u.forceChange || !u.roles.includes(role)) return false
    const { permissions } = currentUser(db, u, role, '')
    return hasCoveragePermissions(role, permissions)
  })
}
function assertUnassigned(db: DB, id: string, remaining: Role[] = []) {
  const nurse =
    !remaining.includes('NURSE') &&
    (db.tasks.some(
      (t) => (t.ownerId === id || t.assignedId === id) && !['CANCELLED', 'COMPLETED'].includes(t.status),
    ) ||
      db.handovers.some((h) => h.toId === id && h.status === 'PENDING'))
  const doctor = !remaining.includes('DOCTOR') && db.patients.some((p) => p.doctorId === id)
  ensure(!nurse && !doctor, '该员工仍有未移交的责任，请先处理患者或任务交接')
}
function updateMembership(ctx: Context, u: User, previousDepartment: string | null) {
  const eligible = coverageRoles(ctx.db, u)
  const available = u.roles.flatMap((role) => ceilings[role])
  u.grants = u.grants.filter((p) => available.includes(p))
  u.denials = u.denials.filter((p) => available.includes(p))
  if (!eligible.includes('DOCTOR')) u.managedDepartments = []
  if (previousDepartment !== u.departmentId)
    u.managedDepartments = u.managedDepartments.filter((d) => d !== previousDepartment)
  for (const d of ctx.db.departments) {
    const member = u.enabled && d.id === u.departmentId
    const revokeManager = d.managerIds.includes(u.id) && (!member || !eligible.includes('DOCTOR'))
    const revokeDuty = d.dutyIds.includes(u.id) && (!member || !eligible.includes('NURSE'))
    if (!revokeManager && !revokeDuty) continue
    if (revokeManager) d.managerIds = d.managerIds.filter((id) => id !== u.id)
    if (revokeDuty) d.dutyIds = d.dutyIds.filter((id) => id !== u.id)
    touch(d)
    log(ctx, '收回原科室管理或值守权限', d.id, 'PERMISSION', u.name)
  }
}
export const userHandlers: Handlers<
  | 'departmentOptions'
  | 'departmentMembers'
  | 'users'
  | 'user'
  | 'staff'
  | 'createUser'
  | 'updateUser'
  | 'setEnabled'
  | 'resetPassword'
  | 'grant'
  | 'departments'
  | 'createDepartment'
  | 'updateDepartment'
  | 'policies'
  | 'updatePolicy'
> = {
  users({ db }, q) {
    return paginate(
      db.users.filter(
        (u) =>
          matches(q, u.name, u.account, u.phone) &&
          (!q.kind || u.roles.some((r) => r === q.kind)) &&
          (!q.departmentId || u.departmentId === q.departmentId) &&
          (!q.status || q.status === (u.enabled ? 'ENABLED' : 'DISABLED')),
      ),
      q,
    )
  },
  user: ({ db }, _, id) => requireRow(db.users, id),
  staff({ db, me }, q) {
    return paginate(
      db.users
        .filter(
          (u) =>
            u.enabled &&
            u.departmentId &&
            (u.departmentId === me.departmentId || me.managedDepartments.includes(u.departmentId)) &&
            (!q.kind || u.roles.some((r) => r === q.kind)) &&
            matches(q, u.name),
        )
        .map((u) => ({
          id: u.id,
          name: u.name,
          roles: u.roles,
          departmentId: u.departmentId!,
          departmentName: u.departmentName!,
        })),
      q,
    )
  },
  createUser(ctx, b) {
    const { db } = ctx
    valid(/^[a-zA-Z][\w.-]{2,31}$/.test(b.account), '账号须以字母开头，长度 3 至 32 位')
    ensure(!db.users.some((u) => u.account === b.account), '员工账号已存在')
    const dept = validateStaff(db, b.phone, b.departmentId, b.roles)
    const { password, ...fields } = b
    const u = insert(db.users, {
      ...record(),
      employeeId: uid(),
      ...fields,
      enabled: true,
      forceChange: true,
      departmentName: dept.name,
      grants: [],
      denials: [],
      managedDepartments: [],
    })
    db.credentials[u.id] = password
    log(ctx, '创建员工账号', u.id, 'ACCOUNT', u.name)
    return reference(u)
  },
  updateUser(ctx, { expectedVersion, ...fields }, id) {
    const { db, me } = ctx,
      u = requireRow(db.users, id)
    allow(u.id !== me.id && !u.roles.includes('PATIENT'), '不能在此编辑本人或患者账号')
    ensure(expectedVersion === u.version, '员工记录已更新，请刷新', 'VERSION_CONFLICT')
    const d = validateStaff(db, fields.phone, fields.departmentId, fields.roles, id)
    allow(u.roles.includes('ADMIN') === fields.roles.includes('ADMIN'), '禁止将管理账号与医疗账号互换')
    const previousDepartment = u.departmentId
    assertUnassigned(db, id, fields.departmentId === previousDepartment ? fields.roles : [])
    Object.assign(u, fields, { departmentName: d.name })
    updateMembership(ctx, u, previousDepartment)
    touch(u)
    revoke(db, id)
    log(ctx, '编辑员工', id, 'ACCOUNT', u.name)
    for (const p of db.patients.filter((x) => x.doctorId === id)) p.doctorName = u.name
    return reference(u)
  },
  setEnabled(ctx, b, id) {
    const { db, me } = ctx,
      u = requireRow(db.users, id)
    allow(me.id !== id, '不能停用本人账号')
    ensure(u.version === b.expectedVersion, '账号已更新，请刷新', 'VERSION_CONFLICT')
    if (!b.enabled) assertUnassigned(db, id)
    u.enabled = b.enabled
    updateMembership(ctx, u, u.departmentId)
    touch(u)
    revoke(db, id)
    log(ctx, b.enabled ? '启用账号' : '停用账号', id, 'ACCOUNT', u.name)
    return reference(u)
  },
  resetPassword(ctx, b, id) {
    const { db } = ctx,
      u = requireRow(db.users, id)
    allow(ctx.me.id !== id && !u.roles.includes('PATIENT'))
    allow(!u.roles.includes('ADMIN'), '不得代其他管理员重置密码')
    ensure(u.version === b.expectedVersion, '账号已更新，请刷新', 'VERSION_CONFLICT')
    db.credentials[id] = b.password
    u.forceChange = true
    updateMembership(ctx, u, u.departmentId)
    touch(u)
    revoke(db, id)
    log(ctx, '重置员工密码', id, 'ACCOUNT', u.name)
    return reference(u)
  },
  grant(ctx, b, id) {
    const { db } = ctx,
      u = requireRow(db.users, id)
    allow(ctx.me.id !== id && !u.roles.includes('PATIENT'))
    ensure(u.version === b.expectedVersion, '账号已更新，请刷新', 'VERSION_CONFLICT')
    valid(
      [...b.grants, ...b.denials].every((p) => u.roles.some((r) => ceilings[r].includes(p))),
      '授权不能超出基础身份范围',
    )
    valid(
      !b.denials.some(
        (p) => b.grants.includes(p) || p === 'home.read' || p === 'profile.read' || p === 'message.read',
      ),
      '授权存在冲突',
    )
    allow(
      !b.managedDepartments.length ||
        (b.managedDepartments.length === 1 &&
          b.managedDepartments[0] === u.departmentId &&
          coverageRoles(db, { ...u, ...b }).includes('DOCTOR')),
      '协调人必须具有同科室完整办理权限',
    )
    u.grants = b.grants
    u.denials = b.denials
    u.managedDepartments = b.managedDepartments
    updateMembership(ctx, u, u.departmentId)
    log(ctx, '调整员工权限', id, 'PERMISSION', u.name)
    return reference(touch(u))
  },
  departmentOptions({ db }) {
    return db.departments.map(({ id, name }) => ({ id, name }))
  },
  departmentMembers({ db }, _, id) {
    const dept = requireRow(db.departments, id)
    return db.users
      .filter((u) => u.departmentId === id)
      .map((u) => ({
        id: u.id,
        name: u.name,
        roles: u.roles,
        account: u.account,
        enabled: u.enabled,
        coverageRoles: coverageRoles(db, u),
        departmentId: id,
        departmentName: dept.name,
      }))
  },
  departments: ({ db }, q) =>
    paginate(
      db.departments.filter((d) => matches(q, d.name, d.code)),
      q,
    ),
  createDepartment(ctx, b) {
    const { db } = ctx
    ensure(!db.departments.some((d) => d.name === b.name || d.code === b.code), '科室名称或编码已存在')
    if (b.parentId) requireRow(db.departments, b.parentId)
    valid(!b.dutyIds.length && !b.managerIds.length, '请创建科室后配置值守与管理人员')
    const d = insert(db.departments, { ...record(), ...b })
    log(ctx, '新增科室', d.id, 'SYSTEM', d.name)
    return reference(d)
  },
  updateDepartment(ctx, { expectedVersion, ...b }, id) {
    const { db } = ctx,
      d = requireRow(db.departments, id)
    ensure(d.version === expectedVersion, '科室已更新，请刷新', 'VERSION_CONFLICT')
    ensure(
      !db.departments.some((x) => x.id !== id && (x.code === b.code || x.name === b.name)),
      '科室名称或编码已存在',
    )
    let parent = b.parentId
    while (parent) {
      valid(parent !== id, '组织树不能循环引用')
      parent = requireRow(db.departments, parent).parentId
    }
    for (const uid of [...b.managerIds, ...b.dutyIds]) {
      const u = requireRow(db.users, uid)
      const eligible = coverageRoles(db, u)
      allow(
        u.departmentId === id &&
          (!b.managerIds.includes(uid) || eligible.includes('DOCTOR')) &&
          (!b.dutyIds.includes(uid) || eligible.includes('NURSE')),
        '请选择当前科室的有效人员',
      )
    }
    Object.assign(d, b)
    touch(d)
    for (const x of [...db.patients, ...db.users].filter((x) => x.departmentId === id))
      x.departmentName = d.name
    log(ctx, '更新科室与值守配置', id, 'PERMISSION', d.name)
    return reference(d)
  },
  policies: ({ db }) => db.policies,
  updatePolicy(ctx, b, id) {
    const p = requireRow(ctx.db.policies, id)
    ensure(b.expectedVersion === p.version, '角色权限已变动，请刷新', 'VERSION_CONFLICT')
    allow(p.role !== 'ADMIN' && b.scope === p.scope, '管理员策略和数据范围不可更改')
    valid(
      b.permissions.every((k) => ceilings[p.role].includes(k)),
      '不能越过身份权限上限',
    )
    valid(
      [
        'home.read',
        'profile.read',
        'message.read',
        ...(p.role === 'PATIENT' ? ['patient.self'] : []),
      ].every((k) => b.permissions.some((v) => v === k)),
      '请保留核心访问权限',
    )
    p.permissions = b.permissions
    touch(p)
    log(ctx, '修改角色权限', id, 'PERMISSION')
    return reference(p)
  },
}
