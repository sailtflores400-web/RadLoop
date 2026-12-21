import { describe, it, expect } from 'vitest'
import { api, type Input, type Operation } from '../../src/contracts/api'
import { transaction } from '../../src/mocks/repositories/store'
import { setup, ok, send, login } from './client'
setup()
describe('契约及隔离', () => {
  it('不同身份的列表、工作台与监控响应符合实际 Schema', async () => {
    const accounts = ['chen', 'li', '13800000001', 'admin']
    const read = new Set(
      Object.keys(api).filter(
        (k) => api[k as Operation].method === 'GET' && !api[k as Operation].path.includes('{id}'),
      ),
    )
    for (const account of accounts) {
      const token = await login(account),
        me = await ok('me', token)
      for (const operation of read) {
        const k = operation as Operation,
          e = api[k]
        if (
          (e.roles && !e.roles.includes(me.role)) ||
          (e.access !== 'session' && e.access !== 'public' && !me.permissions.includes(e.access))
        )
          continue
        const res = await send(k, token)
        if (res.status === 403 && ['logs', 'feedback'].includes(k)) continue
        expect(res.status, k + ':' + JSON.stringify(res)).toBe(200)
        read.delete(k)
      }
      await ok('dashboard', token)
    }
    expect([...read]).toEqual([])
  })
  it('拒绝猜测身份、他人病例、未授权科室以及管理员医疗访问', async () => {
    const doctor = await login('chen'),
      patient = await login('13800000001'),
      admin = await login('admin')
    expect((await send('me')).status).toBe(401)
    expect((await send('patient', doctor, {}, 'patient28')).status).toBe(403)
    expect((await send('case', patient, {}, 'case1')).status).toBe(403)
    expect((await send('reports', admin)).status).toBe(403)
    expect((await send('switchRole', doctor, { role: 'ADMIN' })).status).toBe(403)
    expect((await send('cases', doctor, { pageSize: 201 })).status).toBe(422)
    expect((await send('accept', doctor, { expectedVersion: 1 }, 'task3')).status).toBe(403)
    expect(
      (await send('login', '', { account: 'disabled', password: 'Radloop8', method: 'PASSWORD' })).status,
    ).toBe(403)
    expect(
      (await send('login', '', { account: 'chen', password: 'wrong', method: 'PASSWORD' })).status,
    ).toBe(401)
    await transaction((db) => {
      db.sessions[doctor].expiresAt = '2020-01-01T00:00:00Z'
    })
    expect((await send('me', doctor)).status).toBe(401)
  })
  it('员工授权、强制更换密码、停用和注册绑定', async () => {
    const admin = await login('admin')
    const u = await ok('createUser', admin, {
      account: 'test123',
      name: '测试护士',
      password: 'Password8',
      roles: ['NURSE'],
      departmentId: 'dep0',
      phone: null,
    })
    const auth = await login('test123', 'Password8')
    expect((await send('tasks', auth)).status).toBe(403)
    await ok('changePassword', auth, {
      expectedVersion: u.version,
      currentPassword: 'Password8',
      newPassword: 'Password9',
    })
    expect((await ok('tasks', auth)).total).toBe(0)
    await ok('setEnabled', admin, { enabled: false, expectedVersion: 2 }, u.id)
    expect((await send('me', auth)).status).toBe(401)
    const phone = '13900000001'
    const code = (await ok('sendCode', '', { phone })).demoCode!
    expect((await send('registerPatient', '', { phone, code: '000000', name: '林女士' })).status).toBe(422)
    const token = (await ok('registerPatient', '', { phone, code, name: '林女士' })).token
    expect((await ok('rounds', token)).total).toBe(0)
    expect((await send('bind', token, { number: 'RL-10001', code: 'x', name: '林女士' })).status).toBe(422)
    await ok('bind', token, { name: '林女士', number: 'RL-10001', code: 'RL2026' })
    expect((await ok('rounds', token)).total).toBe(1)
  })
  it('并发签收、重复重试、不同载荷和过时版本', async () => {
    const nurse = await login('li'),
      key = crypto.randomUUID()
    const rs = await Promise.all(
      [key, key, crypto.randomUUID()].map((k) => send('accept', nurse, { expectedVersion: 1 }, 'task3', k)),
    )
    expect(rs.map((r) => r.status).sort()).toEqual([200, 200, 409])
    expect((await send('accept', nurse, { expectedVersion: 2 }, 'task3', key)).code).toBe(
      'IDEMPOTENCY_CONFLICT',
    )
    expect(
      await transaction(
        (db) => db.assignments.filter((a) => a.taskId === 'task3' && a.kind === 'ACCEPT').length,
      ),
    ).toBe(1)
  })
  it('交接前后责任权限切换并留存历史', async () => {
    const li = await login('li'),
      zhou = await login('zhou')
    const h = await ok('handover', li, {
      taskId: 'task5',
      expectedVersion: 1,
      toId: 'zhou',
      reason: '轮班',
      done: '首次联系',
      remaining: '预约',
    })
    expect((await ok('task', li, {}, 'task5')).ownerId).toBe('li')
    expect((await send('task', zhou, {}, 'task5')).status).toBe(403)
    await ok('acceptHandover', zhou, { expectedVersion: h.version }, h.id)
    expect((await send('task', li, {}, 'task5')).status).toBe(403)
    expect((await ok('task', zhou, {}, 'task5')).ownerId).toBe('zhou')
    expect((await ok('handovers', li)).items[0].status).toBe('ACCEPTED')
  })
  it('审批事务失败回滚，改期不另建轮次', async () => {
    const d = await login('chen'),
      n = await login('li'),
      p = await login('13800000001')
    const r = await ok('round', d, {}, 'round0')
    const t = await ok('register', d, {
      roundId: r.id,
      planId: r.plan.id,
      expectedVersion: r.version,
      comment: '手动',
    })
    const a = await ok('assign', d, { nurseId: 'li', expectedVersion: t.version }, t.id)
    const accepted = await ok('accept', n, { expectedVersion: a.version }, t.id)
    const ap = await ok('book', n, {
      taskId: t.id,
      expectedVersion: accepted.version,
      hospital: '中心医院',
      date: '2026-09-10',
      slot: '上午',
    })
    const c = await ok('reschedule', p, {
      appointmentId: ap.id,
      expectedVersion: ap.version,
      desiredDate: '2026-10-02',
      reason: '工作',
      notes: '',
    })
    expect((await send('approve', n, { expectedVersion: c.version, comment: '同意' }, c.id)).status).toBe(
      403,
    )
    expect((await ok('appointments', p)).items[0].date).toBe('2026-09-10')
    const pending = await ok('coordinate', n, { expectedVersion: c.version, comment: '请审核' }, c.id)
    const current = await ok('round', p, {}, r.id)
    expect(current.changes[0].response).toBe('已提交医生审核')
    expect((await ok('round', d, {}, r.id)).changes[0].response).toBe('请审核')
    for (const data of [current, await ok('changes', p), await ok('notices', p)]) {
      expect(JSON.stringify(data)).not.toContain('请审核')
    }
    await ok('approve', d, { expectedVersion: pending.version, comment: '医生确认' }, c.id)
    const after = await ok('round', p, {}, r.id)
    expect(after.changes[0].response).toBe('医生确认')
    expect(after.plan.period).toEqual({ precision: 'DAY', date: '2026-10-02' })
    expect(after.task?.appointment?.date).toBe('2026-10-02')
    expect((await ok('rounds', p)).total).toBe(1)
  })
})

describe('员工档案与责任有效期', () => {
  it('主管责任变更只授予接任医生当前档案访问范围，保留历史发布人', async () => {
    const manager = await login('chen'),
      doctor = await login('zhao'),
      p = await login('13800000002'),
      admin = await login('admin')
    const before = await ok('patient', manager, {}, 'patient1')
    const data = { newDoctorId: 'zhao', expectedVersion: before.version, reason: '门诊轮换' }
    expect((await ok('me', doctor)).employeeId).toBeTruthy()
    expect((await ok('me', p)).employeeId).toBeNull()
    expect((await send('patient', doctor, {}, before.id)).status).toBe(403)
    expect((await send('transferDoctor', admin, data, before.id)).status).toBe(403)
    expect((await send('transferDoctor', manager, { ...data, newDoctorId: 'wu' }, before.id)).status).toBe(
      422,
    )
    const changed = await ok('transferDoctor', manager, data, before.id)
    expect((await ok('me', manager)).managedDepartments).toContain(before.departmentId)
    expect((await send('patient', manager, {}, before.id)).status).toBe(403)
    expect((await send('responsibilities', manager, {}, before.id)).status).toBe(403)
    const history = await ok('responsibilities', doctor, {}, before.id)
    const last = history.filter((h) => h.role === 'DOCTOR')
    expect(last).toHaveLength(2)
    expect(last[0].name).toBe('赵医生')
    expect(last[0].validFrom).toBe(last[1].validTo)
    const sheet = await ok('case', p, {}, 'case1')
    expect(sheet.patient.doctorName).toBe('赵医生')
    expect(sheet.publication?.publisherName).toBe('陈医生')
    const back = { newDoctorId: 'chen', expectedVersion: changed.version, reason: '轮换结束' }
    expect((await send('transferDoctor', doctor, back, before.id)).status).toBe(403)
    await ok('transferDoctor', manager, back, before.id)
    expect((await send('patient', doctor, {}, before.id)).status).toBe(403)
    const session = await ok('switchRole', doctor, { role: 'NURSE' })
    expect((await send('me', doctor)).status).toBe(401)
    expect((await ok('me', session.token)).role).toBe('NURSE')
    expect((await send('switchRole', session.token, { role: 'ADMIN' })).status).toBe(403)
  })
})

describe('OpenAPI 与 HTTP 路由', () => {
  it('每个私有操作均存在且绕过页面直接请求时仍校验身份', async () => {
    for (const k of Object.keys(api) as Operation[]) {
      const e = api[k]
      if (e.access === 'public') continue
      const body = k === 'upload' ? { file: new File(['示例'], 'fixture.txt', { type: 'text/plain' }) } : {}
      const result = await send(k, '', body, e.path.includes('{id}') ? 'missing' : '')
      expect(result.status, k).toBe(401)
    }
  })
  it('按模块限制可用筛选项、日期范围、枚举与分页', async () => {
    const token = await login('chen')
    expect((await send('cases', token, { departmentId: 'dep0' })).status).toBe(422)
    expect((await send('jobs', token, { kind: 'MISSING' })).status).toBe(422)
    expect((await send('findings', token, { kind: 'MISSING' })).status).toBe(200)
    expect((await send('tasks', token, { from: '2026-10-01', to: '2026-01-01' })).status).toBe(422)
    const page = await ok('tasks', token, { pageSize: 1, kind: 'AWAITING_EXAM' })
    expect(page.items).toHaveLength(1)
    expect(page.items[0].needsSupplement).toBe(false)
    expect(page.total).toBeGreaterThan(1)
  })
})

it('上传接口拒绝缺失、重复或额外的表单字段，失败时不产生附件', async () => {
  const patient = await login('13800000001')
  const before = await transaction((db) => db.files.length, false)
  const file = new File(['演示材料'], 'record.txt', { type: 'text/plain' })
  for (const keys of [['report'], ['file', 'file'], ['file', 'patientId']]) {
    const form = new FormData()
    for (const key of keys) form.append(key, file)
    const response = await send('upload', patient, form)
    expect(response.status).toBe(422)
    expect(response.code).toBe('INVALID_FILE')
  }
  expect(await transaction((db) => db.files.length, false)).toBe(before)
})

it('值守范围仅允许催办，不获取他人任务、报告或签收权', async () => {
  const zhou = await login('zhou'),
    li = await login('li'),
    other = await login('sun')
  const item = (await ok('duty', zhou, { keyword: 'RL-10004' })).items[0]
  expect(item.assignedName).toBe('李护士')
  expect(item).not.toHaveProperty('patient')
  expect((await send('task', zhou, {}, item.id)).status).toBe(403)
  expect((await send('report', zhou, {}, 'reportR103')).status).toBe(403)
  expect((await send('accept', zhou, { expectedVersion: item.version }, item.id)).status).toBe(403)
  expect((await send('remindDuty', other, { expectedVersion: item.version }, item.id)).status).toBe(403)
  await ok('remindDuty', zhou, { expectedVersion: item.version }, item.id)
  expect((await ok('notices', li)).items[0].title).toBe('科室值守催办')
  await ok('accept', li, { expectedVersion: item.version }, item.id)
  expect((await ok('duty', zhou, { keyword: item.patientNumber })).total).toBe(0)
  expect((await send('remindDuty', zhou, { expectedVersion: item.version }, item.id)).status).toBe(409)
})

it('撤销阅读权限同时阻止从核查和轮次旁路访问报告', async () => {
  const a = await login('admin'),
    d = await login('chen')
  const u = await ok('user', a, {}, 'chen')
  await ok(
    'grant',
    a,
    { grants: [], denials: ['report.read'], managedDepartments: [], expectedVersion: u.version },
    u.id,
  )
  const me = await ok('me', d)
  expect(me.permissions).not.toContain('followup.complete')
  expect(me.permissions).not.toContain('audit.review')
  expect((await send('findings', d)).status).toBe(403)
  expect((await send('report', d, {}, 'reportR1')).status).toBe(403)
  expect((await ok('round', d, {}, 'round0')).reports).toHaveLength(0)
  expect((await send('complete', d, {}, 'round12')).status).toBe(403)
})
it('科室协调、值守分别核验身份和权限，角色范围和管理员策略只读', async () => {
  const a = await login('admin')
  const members = await ok('departmentMembers', a, {}, 'dep0')
  expect(members.find((m) => m.id === 'li')?.coverageRoles).toEqual(['NURSE'])
  expect(members.find((m) => m.id === 'zhao')?.coverageRoles).toEqual(['DOCTOR', 'NURSE'])
  const dept = (await ok('departments', a)).items.find((d) => d.id === 'dep0')!
  const b = {
    name: dept.name,
    code: dept.code,
    parentId: dept.parentId,
    expectedVersion: dept.version,
    managerIds: ['li'],
    dutyIds: dept.dutyIds,
  }
  expect((await send('updateDepartment', a, b, dept.id)).status).toBe(403)
  expect(
    (await send('updateDepartment', a, { ...b, managerIds: dept.managerIds, dutyIds: ['chen'] }, dept.id))
      .status,
  ).toBe(403)
  const policies = await ok('policies', a)
  for (const p of policies.filter((p) => p.role === 'DOCTOR' || p.role === 'ADMIN')) {
    const scope = p.role === 'ADMIN' ? p.scope : 'DEPARTMENT'
    expect(
      (
        await send(
          'updatePolicy',
          a,
          { expectedVersion: p.version, permissions: p.permissions, scope },
          p.id,
        )
      ).status,
    ).toBe(403)
  }
  const u = await ok('user', a, {}, 'zhao')
  await ok(
    'grant',
    a,
    { grants: [], denials: ['report.read'], managedDepartments: [], expectedVersion: u.version },
    u.id,
  )
  expect((await ok('departmentMembers', a, {}, 'dep0')).find((m) => m.id === u.id)?.coverageRoles).toEqual(
    [],
  )
})

it('个人权限在同科室换岗后受当前身份限制，调科时清除旧配置', async () => {
  const admin = await login('admin')
  const staff = { name: '轮岗员工', phone: null, departmentId: 'dep0' }
  const user = await ok('createUser', admin, {
    ...staff,
    roles: ['DOCTOR'],
    account: 'rolechange',
    password: 'Start1234',
  })
  const original = {
    grants: ['patient.transfer'],
    denials: ['audit.review'],
    managedDepartments: [],
  } satisfies Omit<Input<'grant'>, 'expectedVersion'>
  const granted = await ok('grant', admin, { ...original, expectedVersion: user.version }, user.id)
  const nurse = await ok(
    'updateUser',
    admin,
    { ...staff, roles: ['NURSE'], expectedVersion: granted.version },
    user.id,
  )
  expect(await ok('user', admin, {}, user.id)).toMatchObject(original)
  const session = await login('rolechange', 'Start1234')
  expect((await ok('me', session)).permissions).not.toContain('patient.transfer')
  expect(
    (await send('grant', admin, { ...original, expectedVersion: nurse.version }, user.id)).status,
  ).toBe(422)
  await ok(
    'updateUser',
    admin,
    { ...staff, roles: ['DOCTOR'], departmentId: 'dep1', expectedVersion: nurse.version },
    user.id,
  )
  expect(await ok('user', admin, {}, user.id)).toMatchObject({ grants: [], denials: [] })
})

it('有协调资格的双身份员工切换到护士后不继承医生管理范围', async () => {
  const admin = await login('admin')
  const u = await ok('user', admin, {}, 'zhao')
  await ok(
    'grant',
    admin,
    { expectedVersion: u.version, grants: [], denials: [], managedDepartments: ['dep0'] },
    u.id,
  )
  const doctor = await login('zhao')
  expect((await ok('me', doctor)).managedDepartments).toEqual(['dep0'])
  const nurse = await ok('switchRole', doctor, { role: 'NURSE' })
  expect((await ok('me', nurse.token)).managedDepartments).toEqual([])
  expect((await send('patient', nurse.token, {}, 'patient0')).status).toBe(403)
})

it('角色策略收权后名单不代表当前仍有协调或值守资格', async () => {
  const admin = await login('admin')
  for (const policy of await ok('policies', admin)) {
    if (policy.role !== 'DOCTOR' && policy.role !== 'NURSE') continue
    const doctor = policy.role === 'DOCTOR'
    const key = doctor ? 'managedDepartments' : 'dutyDepartments'
    const account = doctor ? 'chen' : 'zhou'
    expect((await ok('me', await login(account)))[key]).toEqual(['dep0'])
    await ok(
      'updatePolicy',
      admin,
      {
        expectedVersion: policy.version,
        scope: policy.scope,
        permissions: policy.permissions.filter(
          (id) => id !== (doctor ? 'patient.transfer' : 'followup.duty'),
        ),
      },
      policy.id,
    )
    expect(
      (await ok('departmentMembers', admin, {}, 'dep0')).find((u) => u.id === account)?.coverageRoles,
    ).toEqual([])
    expect((await ok('me', await login(account)))[key]).toEqual([])
  }
})

it('调科后注销原会话并原子收回科室管理、值守及患者访问范围', async () => {
  const admin = await login('admin')
  const dept = (await ok('departments', admin)).items.find((d) => d.id === 'dep0')!
  const u = await ok('createUser', admin, {
    account: 'rotation',
    name: '轮转护士',
    password: 'Start1234',
    roles: ['NURSE', 'DOCTOR'],
    departmentId: dept.id,
    phone: null,
  })
  const session = await login('rotation', 'Start1234')
  await ok('changePassword', session, {
    expectedVersion: u.version,
    currentPassword: 'Start1234',
    newPassword: 'Change1234',
  })
  const assignment = {
    name: dept.name,
    code: dept.code,
    parentId: dept.parentId,
    managerIds: [...dept.managerIds, u.id],
    dutyIds: [...dept.dutyIds, u.id],
    expectedVersion: dept.version,
  }
  const v = await ok('updateDepartment', admin, assignment, dept.id)
  expect((await ok('me', session)).dutyDepartments).toContain(dept.id)
  expect((await ok('me', session)).managedDepartments).toEqual([])
  expect((await send('patient', session, {}, 'patient0')).status).toBe(403)
  // A duty assignment alone cannot authorize the chart. Establish and hand
  // over a real nursing responsibility before transferring the employee.
  const doctor = await login('chen')
  const round = await ok('round', doctor, {}, 'round0')
  const task = await ok('register', doctor, {
    roundId: round.id,
    planId: round.plan.id,
    expectedVersion: round.version,
    comment: '轮转跟进',
  })
  const assigned = await ok('assign', doctor, { nurseId: u.id, expectedVersion: task.version }, task.id)
  const accepted = await ok('accept', session, { expectedVersion: assigned.version }, task.id)
  await ok('patient', session, {}, 'patient0')
  const handover = await ok('handover', session, {
    taskId: task.id,
    expectedVersion: accepted.version,
    toId: 'li',
    reason: '即将调科',
    done: '首次联系',
    remaining: '后续预约',
  })
  await ok('acceptHandover', await login('li'), { expectedVersion: handover.version }, handover.id)
  expect((await send('patient', session, {}, 'patient0')).status).toBe(403)
  expect((await ok('me', session)).dutyDepartments).toContain(dept.id)
  await ok(
    'updateUser',
    admin,
    { expectedVersion: 2, departmentId: 'dep1', phone: null, name: '轮转护士', roles: ['NURSE', 'DOCTOR'] },
    u.id,
  )
  expect((await send('me', session)).status).toBe(401)
  const next = await login('rotation', 'Change1234')
  const me = await ok('me', next)
  expect(me.dutyDepartments).toEqual([])
  expect(me.managedDepartments).toEqual([])
  expect((await send('patient', next, {}, 'patient0')).status).toBe(403)
  expect(
    (await send('updateDepartment', admin, { ...assignment, expectedVersion: v.version }, dept.id)).status,
  ).toBe(409)
  const old = (await ok('departments', admin)).items.find((d) => d.id === dept.id)!
  expect([...old.dutyIds, ...old.managerIds]).not.toContain(u.id)
})

it('撤销患者模块授权，患者无法通过首页、回执、附件和改期请求绕过页面限制', async () => {
  const a = await login('admin'),
    p = await login('13800000002')
  const role = (await ok('policies', a)).find((x) => x.role === 'PATIENT')!
  const c = await ok('case', p, {}, 'case1')
  const updated = await ok(
    'updatePolicy',
    a,
    {
      expectedVersion: role.version,
      scope: role.scope,
      permissions: role.permissions.filter((k) => k !== 'followup.read'),
    },
    role.id,
  )
  const visible = await ok('case', p, {}, c.id)
  expect(visible.roundId).toBeNull()
  expect(
    (await send('upload', p, { file: new File(['附件'], 'report.txt', { type: 'text/plain' }) })).status,
  ).toBe(403)
  expect((await send('feedback', p)).status).toBe(403)
  expect(
    (
      await send('reschedule', p, {
        appointmentId: 'unknown',
        expectedVersion: 1,
        desiredDate: '2026-10-01',
        reason: '说明',
        notes: '',
      })
    ).status,
  ).toBe(403)
  expect((await ok('dashboard', p)).rounds).toHaveLength(0)
  await ok(
    'updatePolicy',
    a,
    {
      expectedVersion: updated.version,
      scope: role.scope,
      permissions: role.permissions.filter((k) => k !== 'caseSheet.read'),
    },
    role.id,
  )
  expect(
    (await send('acknowledge', p, { expectedVersion: c.version, publicationId: c.publication!.id }, c.id))
      .status,
  ).toBe(403)
  expect((await ok('dashboard', p)).cases).toHaveLength(0)
})
