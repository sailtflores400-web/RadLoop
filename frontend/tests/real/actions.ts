import { randomBytes } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import { click, modal, select, date, confirm, nav, drawer } from '../e2e/actions'

// Check the public API boundary separately from the following role redirect.
// A failed submission must not leave a headed run waiting for its full test timeout.
async function authenticate(p: Page, button: string, action: 'login' | 'codes' | 'register') {
  const [reply] = await Promise.all([
    p.waitForResponse(
      (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/auth/' + action,
      { timeout: 15000 },
    ),
    click(p, button),
  ])
  expect(reply.status()).toBe(200)
}

export async function login(p: Page, name: string) {
  if (process.env.RADLOOP_TEST_CHROME) await p.bringToFront()
  await p.goto('/')
  await p.getByPlaceholder('请输入员工账号').fill(name)
  await p.getByPlaceholder('请输入密码').fill(process.env.RADLOOP_TEST_PASS!)
  await authenticate(p, '登录', 'login')
  await expect(p).toHaveURL(/\/(doctor|nurse|admin)$/)
  await expect(p.locator('main h1').first()).toBeVisible()
}

const example = { name: '虚构林女士', number: 'F-PHASE-2', phone: '13900000127' }
export async function openRecord(p: Page, profile = example) {
  await nav(p, '患者管理')
  await click(p, '新建档案')
  const m = modal(p)
  await m.getByPlaceholder('请输入档案编号').fill(profile.number)
  await m.getByPlaceholder('请输入患者姓名').fill(profile.name)
  await m.getByPlaceholder('请输入核验手机号').fill(profile.phone)
  await select(p, m.locator('.arco-select'), '女')
  await m.getByPlaceholder('请输入年龄').fill('42')
  await confirm(p)
  await click(p, '建立随访目标')
  await modal(p).getByPlaceholder('请输入对象名称').fill('右肺上叶结节')
  await confirm(p, '虚构对照位置')
  await expect(p.locator('main')).toContainText('右肺上叶结节')
}

export async function patientAccess(p: Page, profile = example, register = true) {
  if (process.env.RADLOOP_TEST_CHROME) await p.bringToFront()
  await p.setViewportSize({ width: 375, height: 812 })
  await p.goto(register ? '/register' : '/login?patient')
  if (register) await p.getByPlaceholder('请输入档案上的姓名').fill(profile.name)
  await p.getByPlaceholder('请输入手机号').fill(profile.phone)
  await authenticate(p, '获取验证码', 'codes')
  const otp = (await p.getByText(/隔离核验码/).innerText()).match(/\d{6}/)![0]
  await p.getByPlaceholder('请输入验证码').fill(otp)
  await authenticate(p, register ? '注册并绑定档案' : '登录', register ? 'register' : 'login')
}

export async function issueTicket(doc: Page, releaseRefresh?: () => void) {
  await click(doc, '签发或重领绑定码')
  await modal(doc).locator('.arco-btn-primary').click()
  const ticket = (await doc.locator('.ticket-code').innerText()).trim()
  // A slow detail refresh must never leave the signing prompt on top of the credential.
  expect(await doc.locator('.arco-modal:visible').count()).toBe(1)
  const issued = doc.getByRole('dialog', { name: '一次性绑定凭据' })
  if (releaseRefresh) {
    try {
      await expect(issued.locator('.arco-btn-primary')).toBeDisabled()
    } finally {
      releaseRefresh()
    }
  }
  await issued.locator('.arco-btn-primary').click()
  await expect(issued).toBeHidden()
  await expect(doc.locator('.ticket-code')).toHaveCount(0)
  return ticket
}

export async function bind(p: Page, doc: Page, profile = example) {
  await patientAccess(p, profile)
  const ticket = await issueTicket(doc)
  await p.getByPlaceholder('请输入档案编号').fill(profile.number)
  await p.getByPlaceholder('请输入绑定码').fill(ticket)
  await click(p, '确认绑定')
  await expect(p.locator('main h1')).toContainText(profile.name)
}

export async function sign(
  p: Page,
  code: string,
  content: string,
  consult: boolean | 'discussion' = false,
) {
  await click(p, '录入签署报告')
  const m = modal(p)
  await m.getByPlaceholder('请输入文档编号').fill(code)
  if (consult)
    await select(p, m.locator('.arco-select').first(), consult === 'discussion' ? '讨论意见' : '正式会诊')
  await select(p, m.locator('.arco-select').nth(1), '右肺上叶结节')
  if (consult) await select(p, m.locator('.arco-select').nth(2), 'R1')
  await m.getByPlaceholder('请输入检查项目').fill('胸部 CT')
  await m.getByPlaceholder('请输入检查医院').fill('虚构院')
  const day = consult === 'discussion' ? '2026-03-10' : consult ? '2026-04-12' : '2026-01-10'
  await date(m.locator('.arco-picker input'), day)
  await m.getByPlaceholder('YYYY-MM-DDTHH:mm:ss+08:00').fill(day + 'T10:30:00+08:00')
  await confirm(p, content)
}

export async function verifyLedger(
  doc: Page,
  target = '右肺上叶结节',
  end = '2026-12-31',
  status = '来源正常',
) {
  await click(doc, '核实执行台账')
  const m = modal(doc)
  await select(doc, m.locator('.arco-select').first(), target)
  await m.getByPlaceholder('请输入核验来源').fill('虚构影像科逐项勾对记录')
  await date(m.locator('.arco-picker input').first(), '2026-01-01')
  await date(m.locator('.arco-picker input').last(), end)
  await select(doc, m.locator('.arco-select').last(), status)
  await confirm(doc)
}

export async function fit(p: Page) {
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  expect(overflow).toBeLessThanOrEqual(1)
}

export async function material(
  p: Page,
  content: string,
  day: string,
  signed = false,
  beforeSubmit?: () => Promise<void>,
) {
  await p.goto('/patient/upload')
  await p
    .locator('input[type=file]')
    .setInputFiles({ name: 'fiction.txt', mimeType: 'text/plain', buffer: Buffer.from(content) })
  await expect(p.getByText('fiction.txt')).toBeVisible()
  if (await p.getByText('沿用原检查信息').isVisible()) {
    await expect(p.getByPlaceholder('请选择检查日期')).toHaveCount(0)
    await expect(p.locator('main')).toContainText('检查日期　2026-09-12')
    await expect(p.locator('main')).toContainText('检查医院　虚构院外')
  } else {
    await p.getByPlaceholder('请输入检查医院').fill('虚构院外')
    await date(p.getByPlaceholder('请选择检查日期'), day)
  }
  if (signed) await date(p.getByPlaceholder('按报告填写，北京时间'), day + ' 11:30:00')
  await p.getByPlaceholder('请填写报告文字或检查情况').fill(content)
  const submit = p.getByRole('button', { name: '提交材料' })
  await submit.scrollIntoViewIfNeeded()
  const box = (await submit.boundingBox())!
  const navBox = (await p.locator('.bottom-nav').boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(navBox.y)
  await beforeSubmit?.()
  const registersExam = !(await p.getByText(/沿用原检查信息|本轮已登记检查/).isVisible())
  await click(p, '提交材料')
  if (registersExam) {
    await expect(modal(p)).toContainText('请核实本次检查')
    await expect(modal(p)).toContainText('虚构院外')
    await expect(modal(p)).toContainText(day)
    await confirm(p)
  }
  await expect(p).toHaveURL(/patient\/followups\//)
}

export async function checkReport(p: Page, kind: string) {
  await nav(p, '报告管理')
  await p.getByRole('link', { name: '核对材料', exact: true }).first().click()
  await expect(p.locator('main')).toContainText('报告预览')
  await expect(p).toHaveURL(/nurse\/reports\//)
  await expect(p.locator('main h1').first()).toContainText(kind)
  await p.getByRole('button', { name: '核对材料', exact: true }).click()
  await click(modal(p), '身份匹配，检查项目、日期及材料完整')
  await confirm(p)
  await click(p, '提交医生审核')
  await confirm(p)
  await expect(p.getByText('提交医生审核', { exact: true })).toHaveCount(0)
}

export async function newStaff(a: Page, username: string, label: string, role: '医生' | '护士') {
  await click(a, '新建员工账号')
  const initial = randomBytes(15).toString('hex')
  const replacement = randomBytes(15).toString('hex')
  await drawer(a).getByPlaceholder('请输入员工姓名').fill(label)
  await drawer(a).getByPlaceholder('设置登录账号').fill(username)
  await select(a, drawer(a).locator('.arco-select').first(), '虚构影像科')
  await select(a, drawer(a).locator('.arco-select').last(), role)
  await drawer(a).getByPlaceholder('设置至少 8 位临时密码').fill(initial)
  await click(a, '创建账号')
  await expect(drawer(a)).toHaveCount(0)

  return async (employee: Page) => {
    await employee.goto('/')
    await employee.getByPlaceholder('请输入员工账号').fill(username)
    await employee.getByPlaceholder('请输入密码').fill(initial)
    await click(employee, '登录')
    await expect(employee.getByText('设置新密码')).toBeVisible()
    await employee.getByPlaceholder('请输入原密码').fill(initial)
    await employee.getByPlaceholder('至少 8 位字符').fill(replacement)
    await employee.getByPlaceholder('请再次输入新密码').fill(replacement)
    await click(employee, '确认修改')

    await expect(employee.locator('main h1').first()).toBeVisible()
  }
}
