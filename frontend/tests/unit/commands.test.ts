import { expect, it } from 'vitest'
import { login, ok, send, setup } from './client'
import { currentRound, dateText } from '../../src/pages/patient/arrangement'
setup()

it('组织树、员工资料与授权策略在新请求上即时生效，重置时注销全部会话', async () => {
  const a = await login('admin'),
    d = await login('chen')
  const b = { name: '影像会诊组', code: 'RAD-TEAM', managerIds: [], dutyIds: [], parentId: 'dep0' }
  const dept = await ok('createDepartment', a, b)
  expect(
    (await send('updateDepartment', a, { ...b, parentId: dept.id, expectedVersion: dept.version }, dept.id))
      .status,
  ).toBe(422)
  const members = await ok('departmentMembers', a, {}, 'dep0')
  expect(members.some((member) => member.account === 'chen')).toBe(true)
  const me = await ok('me', d)
  const change = await ok('updateProfile', d, { expectedVersion: me.version, phone: '13700008888' })
  expect((await ok('me', d)).phone).toBe('13700008888')
  const rule = (await ok('policies', a)).find((x) => x.role === 'DOCTOR')!
  await ok(
    'updatePolicy',
    a,
    {
      expectedVersion: rule.version,
      permissions: rule.permissions.filter((k) => k !== 'caseSheet.read'),
      scope: rule.scope,
    },
    rule.id,
  )
  expect((await send('cases', d)).status).toBe(403)
  expect((await ok('me', d)).permissions).not.toContain('caseSheet.publish')
  await ok('resetPassword', a, { expectedVersion: change.version, password: 'Another8' }, me.id)
  expect((await send('me', d)).status).toBe(401)
  const changed = await login('chen', 'Another8')
  expect((await ok('me', changed)).forceChange).toBe(true)
  await ok('logout', changed)
  expect((await send('me', changed)).status).toBe(401)
  await ok('reset', a, { confirm: 'RESET' })
  expect((await send('me', a)).status).toBe(401)
  const restored = await login('chen')
  expect((await ok('me', restored)).phone).toBe(me.phone)
  expect((await ok('cases', restored)).total).toBeGreaterThan(0)
})

it('单独创建同部位对象，只预览或删除未发布草稿不会创建回执与患者通知', async () => {
  const d = await login('chen'),
    p = await login('13800000001')
  const count = (await ok('notices', p)).total
  const target = await ok('createTarget', d, {
    patientId: 'patient0',
    label: '右肺上叶结节',
    description: '序列 3 图像 98，另一结节',
  })
  const data = {
    patientId: 'patient0',
    exam: '胸部 CT',
    examDate: '2026-04-10',
    department: '放射科',
    reportIds: [],
    reportVersionIds: [],
    fileIds: [],
    content: '初次记录',
    opinion: '核实影像',
    targetId: target.id,
    targetLabel: '右肺上叶结节',
    period: null,
    requirements: '',
  }
  const draft = await ok('createCase', d, data)
  const edit = await ok(
    'updateCase',
    d,
    { ...data, content: '复核后内容', expectedVersion: draft.version },
    draft.id,
  )
  const preview = await ok('preview', d, {}, draft.id)
  expect(preview.current.content).toEqual('复核后内容')
  expect(preview.receipt).toBeNull()
  expect((await send('preview', p, {}, draft.id)).status).toBe(403)
  expect(await ok('versions', d, {}, draft.id)).toHaveLength(2)
  await ok('deleteCase', d, { expectedVersion: edit.version }, draft.id)
  expect((await send('case', d, {}, draft.id)).status).toBe(404)
  expect((await ok('notices', p)).total).toBe(count)
})

it('导入预约后由责任护士关联，患者撤销改期保留预约，护士取消后保留原因', async () => {
  const a = await login('admin'),
    d = await login('chen'),
    n = await login('li'),
    p = await login('13800000001')
  const r = await ok('round', d, {}, 'round0')
  const t = await ok('register', d, {
    roundId: r.id,
    planId: r.plan.id,
    expectedVersion: r.version,
    comment: '人工登记',
  })
  const assigned = await ok('assign', d, { nurseId: 'li', expectedVersion: t.version }, t.id)
  await ok('accept', n, { expectedVersion: assigned.version }, t.id)
  const appointment = {
    number: r.patient.number,
    roundId: r.id,
    date: '2026-09-09',
    slot: '14:00',
    hospital: '市中心医院',
  }
  await ok('import', a, { source: 'APPOINTMENT', fileName: '预约记录.csv', rows: [appointment] })
  const existing = (await ok('appointments', n, { roundId: r.id })).items[0]
  expect(existing.linked).toBe(false)
  const link = await ok('link', n, { taskId: t.id, expectedVersion: existing.version }, existing.id)
  expect((await ok('appointments', p)).total).toBe(1)
  const pending = await ok('reschedule', p, {
    appointmentId: link.id,
    expectedVersion: link.version,
    desiredDate: '2026-09-13',
    reason: '工作日冲突',
    notes: '',
  })
  const cancel = { expectedVersion: link.version, reason: '患者另行安排' }
  expect((await send('cancelBooking', n, cancel, link.id)).status).toBe(409)
  await ok('cancelChange', p, { expectedVersion: pending.version }, pending.id)
  expect((await ok('appointments', p)).items[0].date).toBe(appointment.date)
  const booked = await ok('round', p, {}, r.id)
  expect(dateText(booked)).toBe(appointment.date)
  await ok('cancelBooking', n, cancel, link.id)
  const cancelled = await ok('round', p, {}, r.id)
  expect(cancelled.task?.appointmentId).toBeNull()
  expect(dateText(cancelled)).toContain('原预约已取消')
  expect(dateText(cancelled)).not.toContain(appointment.date)
  // An external cancellation after closure preserves the task's historical reference.
  const retained = { ...cancelled, task: { ...booked.task!, appointment: cancelled.appointments[0] } }
  expect(dateText({ ...retained, examinedAt: '2026-09-05' })).toBe('原预约已取消 · 检查 2026-09-05')
  expect(
    dateText({ ...retained, appointments: [{ ...cancelled.appointments[0], status: 'FULFILLED' }] }),
  ).toBe('已使用预约 2026-09-09')
  const later = {
    ...retained,
    plan: { ...retained.plan, period: { precision: 'MONTH' as const, month: '2026-11' } },
  }
  const next = { ...booked, task: null, appointments: [{ ...booked.appointments[0], date: '2026-10-01' }] }
  expect(currentRound([later, next])).toBe(next)
  expect((await ok('appointments', n, { roundId: r.id, status: 'CANCELLED' })).items[0].reason).toBe(
    cancel.reason,
  )
})

it('回访、升级反馈和医生答复可追溯，已读状态按账号隔离', async () => {
  const p = await login('13800000001'),
    d = await login('chen'),
    n = await login('li')
  const r = await ok('round', d, {}, 'round0')
  const t = await ok('register', d, {
    roundId: r.id,
    expectedVersion: r.version,
    planId: r.plan.id,
    comment: '登记',
  })
  const a = await ok('assign', d, { expectedVersion: t.version, nurseId: 'li' }, t.id)
  const accepted = await ok('accept', n, { expectedVersion: a.version }, t.id)
  await ok('contact', n, {
    taskId: t.id,
    expectedVersion: accepted.version,
    kind: 'REMINDER',
    content: '请携带既往资料',
  })
  const feedback = await ok('addFeedback', p, { taskId: t.id, content: '已携带外院 CT，能否一并复核？' })
  const escalated = await ok(
    'escalate',
    n,
    { expectedVersion: feedback.version, comment: '请主管医生确认' },
    feedback.id,
  )
  const answer = { expectedVersion: escalated.version, content: '请携带完整报告' }
  expect((await send('reply', n, answer, feedback.id)).status).toBe(403)
  await ok('reply', d, answer, feedback.id)
  expect((await ok('feedback', p)).items[0].replies.at(-1)?.content).toBe(answer.content)
  const first = (await ok('notices', p, { status: 'UNREAD' })).items[0]
  expect((await send('read', n, { expectedVersion: first.version }, first.id)).status).toBe(403)
  await ok('read', p, { expectedVersion: first.version }, first.id)
  expect((await ok('notices', p, { status: 'READ' })).total).toBe(1)
  await ok('readAll', p)
  expect((await ok('notices', p, { status: 'UNREAD' })).total).toBe(0)
  expect((await ok('notices', n, { status: 'UNREAD' })).total).toBeGreaterThan(0)
})

it('拒绝和撤销交接都不改变原任务责任人', async () => {
  const li = await login('li'),
    zhou = await login('zhou')
  const command = {
    taskId: 'task5',
    toId: 'zhou',
    reason: '轮班',
    done: '初次联系',
    remaining: '核对检查安排',
  }
  const first = await ok('handover', li, { ...command, expectedVersion: 1 })
  await ok('rejectHandover', zhou, { expectedVersion: first.version, reason: '同时间有值守安排' }, first.id)
  const current = await ok('task', li, {}, command.taskId)
  expect(current.ownerId).toBe('li')
  const second = await ok('handover', li, { ...command, expectedVersion: current.version })
  await ok('cancelHandover', li, { expectedVersion: second.version }, second.id)
  expect((await send('acceptHandover', zhou, { expectedVersion: second.version }, second.id)).status).toBe(
    409,
  )
  expect((await ok('task', li, {}, command.taskId)).ownerId).toBe('li')
})

it('证据原文、驳回、人工核实与补证处置独立留痕', async () => {
  const d = await login('chen')
  const all = (await ok('findings', d, { pageSize: 100 })).items
  const gap = all.find((f) => f.kind === 'DATA_GAP')!
  const plan = all.find((f) => f.kind === 'PLAN_CHANGE')!
  const lack = all.find((f) => f.kind === 'INSUFFICIENT' && f.roundId === 'round12')!
  const evidence = await ok('evidence', d, {}, lack.id)
  expect(evidence.length).toBeGreaterThan(0)
  const detail = await ok('finding', d, {}, lack.id)
  expect(detail.evidence).toEqual(evidence)
  await ok('dismiss', d, { expectedVersion: plan.version, reason: '人工核实，无需变更' }, plan.id)
  await ok('confirm', d, { expectedVersion: gap.version, comment: '已核查外部台账' }, gap.id)
  expect((await ok('finding', d, {}, gap.id)).status).toBe('CONFIRMED')
  expect((await ok('finding', d, {}, plan.id)).status).toBe('DISMISSED')
  const r = detail.round!,
    report = detail.reports.find((x) => x.kind === 'RECHECK')!
  await ok(
    'supplement',
    d,
    {
      expectedVersion: r.version,
      reportVersionId: report.currentVersionId,
      reason: '补充原目标评价',
      findingId: lack.id,
    },
    r.id,
  )
  const updated = await ok('round', d, {}, r.id)
  expect(updated.task?.needsSupplement).toBe(true)
  expect(updated.task?.status).toBe('IN_PROGRESS')
  expect((await ok('finding', d, {}, lack.id)).status).toBe('CONFIRMED')
})

it('更正候选时间不改变本轮，审核采纳才建立下一轮及任务', async () => {
  const d = await login('chen')
  const f = (await ok('findings', d, { kind: 'NEXT_ROUND', status: 'PENDING_REVIEW' })).items[0]
  const detail = await ok('finding', d, {}, f.id)
  const period = { precision: 'MONTH' as const, month: '2027-05' }
  await ok(
    'correctRecommendation',
    d,
    { expectedVersion: f.version, period, comment: '复核候选时间' },
    f.id,
  )
  const corrected = await ok('finding', d, {}, f.id)
  expect(corrected.round?.plan).toEqual(detail.round?.plan)
  const rec = corrected.recommendation!
  const review = {
    expectedVersion: rec.version,
    period,
    decision: 'APPROVE_NEXT' as const,
    comment: '按复核时间复查原对象',
  }
  expect(
    (await send('next', d, { ...review, expectedVersion: detail.recommendation!.version }, rec.id)).status,
  ).toBe(409)
  await ok('next', d, review, rec.id)
  const after = await ok('finding', d, {}, f.id)
  const next = await ok('round', d, {}, after.recommendation!.nextRoundId!)
  expect(next.targetId).toBe(rec.targetId)
  expect(next.sequence).toEqual(detail.round!.sequence + 1)
  expect(next.plan.period).toEqual(period)
  expect(next.task?.status).toBe('PENDING_ASSIGNMENT')
  expect(after.round?.task?.status).toBe('COMPLETED')
})

it('交接生效后按当前责任授予附件读取权，上传人不得跨任务重用已提交附件', async () => {
  const li = await login('li'),
    zhou = await login('zhou')
  const file = await ok('upload', li, { file: new File(['检查内容'], 'ct.txt', { type: 'text/plain' }) })
  const body = {
    taskId: 'task5',
    expectedVersion: 1,
    fileIds: [file.id],
    hospital: '检查中心',
    content: '影像复查',
    examDate: '2026-09-13',
    supplementsVersionId: null,
  }
  const report = await ok('submitReport', li, body)
  expect((await send('submitReport', li, { ...body, taskId: 'task6' })).code).toBe('FILE_REFERENCED')
  expect((await send('download', zhou, {}, file.id)).status).toBe(403)
  const t = await ok('task', li, {}, 'task5')
  const h = await ok('handover', li, {
    taskId: t.id,
    expectedVersion: t.version,
    toId: 'zhou',
    reason: '轮班交接',
    done: '已提交材料',
    remaining: '待核验',
  })
  await ok('download', li, {}, file.id)
  await ok('acceptHandover', zhou, { expectedVersion: h.version }, h.id)
  expect((await send('report', li, {}, report.id)).status).toBe(403)
  expect((await send('download', li, {}, file.id)).status).toBe(403)
  expect((await ok('download', zhou, {}, file.id)).file.id).toBe(file.id)
})
