import { expect, test, type Page } from '@playwright/test'
import { click, confirm, logout, track } from '../e2e/actions'
import { login, openRecord, fit, patientAccess, issueTicket } from './actions'

test('T1/T4 先注册，防止同名错绑，核验重领、免重绑、撤销和本人解绑', async ({ page: doc, context }) => {
  test.skip(process.env.RADLOOP_TEST_MODE !== 'manual')
  const [patient, sameName, otherTab] = await Promise.all([
    context.newPage(),
    context.newPage(),
    context.newPage(),
  ])
  const errors = [doc, patient, sameName, otherTab].map(track)
  const run = test.info().repeatEachIndex
  const phone = (offset: number) => '139' + String(run * 2 + offset).padStart(8, '0')
  const profile = { name: '虚构同名甲', number: 'F-FIRST-REG-' + run, phone: phone(41) }
  const second = { ...profile, phone: phone(42) }
  await patientAccess(patient, profile)
  await expect(patient.getByText('绑定患者档案', { exact: true })).toBeVisible()
  await fit(patient)
  await patientAccess(sameName, second)
  await login(doc, 'docb')
  await openRecord(doc, profile)
  let issued = 0
  doc.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/binding-tickets')) issued += 1
  })
  const detail = '**/api/v1/patients/*'
  let release!: () => void
  const pause = new Promise<void>((resolve) => {
    release = resolve
  })
  await doc.route(detail, async (route) => {
    if (issued === 1 && route.request().method() === 'GET') await pause
    await route.continue()
  })
  const first = await issueTicket(doc, release)
  expect(issued).toBe(1)
  await doc.unrouteAll({ behavior: 'wait' })
  const current = await issueTicket(doc)
  expect(issued).toBe(2)
  const verify = async (p: Page, code: string, status: number) => {
    await p.getByPlaceholder('请输入档案编号').fill(profile.number)
    await p.getByPlaceholder('请输入绑定码').fill(code)
    const api = p.waitForResponse(
      (r) => new URL(r.url()).pathname.endsWith('/patient-bindings') && r.request().method() === 'POST',
    )
    await click(p, '确认绑定')
    expect((await api).status()).toBe(status)
    if (status !== 200) await expect(p.getByText('绑定患者档案', { exact: true })).toBeVisible()
  }
  await verify(patient, first, 422)
  await verify(sameName, current, 422)
  await verify(patient, current, 200)
  await expect(patient.locator('main h1')).toContainText(profile.name)
  await patient.reload()
  await expect(patient.locator('main')).toContainText('暂无复查安排')
  await logout(patient)
  await patientAccess(patient, profile, false)
  await expect(patient.locator('main h1')).toContainText(profile.name)
  await patientAccess(otherTab, profile, false)
  await expect(otherTab.locator('main h1')).toContainText(profile.name)
  await click(patient.locator('.bottom-nav'), '我的')
  await click(patient, '解除档案绑定')
  await patient.getByPlaceholder('请输入解除原因').fill('虚构本人申请解除')
  await confirm(patient)
  await expect(patient).toHaveURL(/login/)
  await expect(otherTab).toHaveURL(/login/, { timeout: 15000 })
  await expect(otherTab.locator('body')).not.toContainText(profile.name)
  await patientAccess(patient, profile, false)
  await verify(patient, current, 422)
  await doc.reload()
  const third = await issueTicket(doc)
  expect(issued).toBe(3)
  await verify(patient, third, 200)
  await expect(patient.locator('main h1')).toContainText(profile.name)
  await doc.reload()
  await click(doc, '撤销凭据或解绑')
  await confirm(doc, '主管核实后撤销关联')
  await expect(patient).toHaveURL(/login/, { timeout: 15000 })
  await expect(patient.locator('body')).not.toContainText(profile.name)
  expect(errors.flat()).toEqual([])
})

test('T1/T4 服务端已提交但响应丢失时保留原幂等键，单次绑定码不能回显', async ({ page: doc, context }) => {
  test.skip(process.env.RADLOOP_TEST_MODE !== 'manual')
  const patient = await context.newPage()
  const errors = [doc, patient].map(track)
  const run = test.info().repeatEachIndex
  const profile = {
    number: 'F-LOST-RESPONSE-' + run,
    name: '虚构重试甲',
    phone: '139' + String(run + 3201).padStart(8, '0'),
  }
  await login(doc, 'docb')
  await openRecord(doc, profile)
  async function loseFirstResponse(p: Page, endpoint: string) {
    let initialKey = ''
    let retried = false
    await p.route('**/' + endpoint, async (route) => {
      const key = route.request().headers()['idempotency-key']
      if (initialKey) {
        retried = key === initialKey
        await route.continue()
        return
      }
      initialKey = key
      const reply = await route.fetch()
      expect(reply.status()).toBe(200)
      await reply.dispose()
      await route.abort('failed')
    })
    return () => retried
  }
  const ticketRetried = await loseFirstResponse(doc, 'binding-tickets')
  const retry = doc.waitForResponse((r) => r.url().endsWith('/binding-tickets'))
  await click(doc, '签发或重领绑定码')
  await click(doc, '确认签发')
  const result = await retry
  expect(result.status()).toBe(409)
  expect((await result.json()).code).toBe('ONE_TIME_RESPONSE')
  expect(ticketRetried()).toBe(true)
  const dialog = doc.getByRole('dialog', { name: '签发或重领绑定码' })
  await expect(dialog).toContainText('档案或绑定状态已变化')
  await expect(doc.locator('.ticket-code')).toHaveCount(0)
  await dialog.locator('.arco-btn-primary').click()
  await expect(dialog).toBeHidden()
  await doc.unrouteAll({ behavior: 'wait' })
  const ticket = await issueTicket(doc)
  await patientAccess(patient, profile)
  const bindRetried = await loseFirstResponse(patient, 'patient-bindings')
  await patient.getByPlaceholder('请输入档案编号').fill(profile.number)
  await patient.getByPlaceholder('请输入绑定码').fill(ticket)
  await click(patient, '确认绑定')
  await expect(patient.locator('main h1')).toContainText(profile.name)
  expect(bindRetried()).toBe(true)
  await patient.reload()
  await expect(patient.locator('main h1')).toContainText(profile.name)
  expect(errors.flat()).toEqual([])
})
