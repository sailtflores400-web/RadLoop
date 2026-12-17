import { test, expect } from '@playwright/test'
import { click, login, select, nav, track, date } from './actions'

test('病例单下拉加载后续患者，上传临时附件后锁定档案，移除后可以改选', async ({ page }) => {
  const errors = track(page)
  const queries: URL[] = []
  page.on('request', (req) => {
    const u = new URL(req.url())
    if (u.pathname === '/api/v1/patients') queries.push(u)
  })
  await login(page, 0)
  await click(page, '新建病例单')
  const choice = page.locator('.arco-select').first()
  await choice.click()
  const list = page.locator('.arco-select-popup-inner:visible').first()
  await expect(list).toContainText('林女士')
  await expect(list).not.toContainText('金子涵')
  await list.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await expect(list).toContainText('金子涵')
  expect(queries.some((u) => u.searchParams.get('page') === '2')).toBe(true)
  await list.getByText(/金子涵/).click()
  await expect(choice).toContainText('RL-10028')
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: '演示材料.txt', mimeType: 'text/plain', buffer: Buffer.from('虚构资料') })
  await expect(page.locator('main')).toContainText('切换患者前，请先移除已选择的附件')
  await expect(choice).toHaveClass(/arco-select-disabled/)
  await page.getByLabel('移除文件').click()
  await expect(choice).not.toHaveClass(/arco-select-disabled/)
  await select(page, choice, '林女士')
  await expect(choice).toContainText('RL-10001')
  await expect(page.locator('main')).not.toContainText('演示材料.txt')
  expect(errors).toEqual([])
})

test('病例单与计划深链接解析首页以外的患者，核查按档案号检索并只提交该档案', async ({ page }) => {
  const errors = track(page)
  await login(page, 0)
  for (const path of ['cases', 'followups']) {
    await page.goto('/doctor/' + path + '/new?patientId=patient27')
    await expect(page.locator('.arco-select').first()).toContainText('金子涵')
    await expect(page.locator('.arco-select').first()).toContainText('RL-10028')
  }
  await nav(page, 'AI 智能核查')
  const fields = page.locator('.audit-form .arco-select')
  await select(page, fields.first(), '指定患者')
  const patient = fields.nth(1)
  await patient.click()
  await patient.locator('input').first().fill('RL-10028')
  const menu = page.locator('.arco-select-popup-inner:visible').first()
  await expect(menu).toContainText('金子涵')
  await expect(menu).not.toContainText('林女士')
  await menu.getByText(/金子涵/).click()
  await expect(patient).toContainText('RL-10028')
  const submitted = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/audit-jobs'))
  await click(page, '开始核查')
  expect((await submitted).postDataJSON()).toMatchObject({ scope: 'PATIENT', patientId: 'patient27' })
  await expect(page.locator('main')).toContainText('已处理 1 份文档')
  expect(errors).toEqual([])
})

test('限定原始报告日期后按所选范围排队，同轮次会诊仍用于核实计划版本', async ({ page }) => {
  const errors = track(page)
  await login(page, 0)
  await click(page, '开始智能核查')
  const form = page.locator('.audit-form')
  await select(page, form.locator('.arco-select').first(), '原始报告与会诊')
  await date(form.getByPlaceholder('开始日期'), '2026-04-09')
  await date(form.getByPlaceholder('结束日期'), '2026-04-11')
  const request = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/audit-jobs'))
  await click(form, '开始核查')
  expect((await request).postDataJSON()).toEqual({
    scope: 'ORIGINAL',
    from: '2026-04-09',
    to: '2026-04-11',
  })
  await expect(page.locator('main')).toContainText('已处理 2 份文档')
  const target = page.locator('tbody tr').filter({ hasText: '林女士' }).filter({ hasText: '疑似漏登' })
  await click(target, '核查详情')
  await expect(page.locator('.evidence-doc')).toHaveCount(2)
  await expect(page.locator('.evidence-doc').nth(1)).toContainText('2026-04-15')
  await expect(page.locator('.evidence-doc').nth(1).locator('mark').first()).toContainText(
    '提前至 2026 年 9 月',
  )
  expect(errors).toEqual([])
})
