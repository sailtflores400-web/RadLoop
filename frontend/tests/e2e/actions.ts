import { expect, type Page, type Locator } from '@playwright/test'
export const text = (p: Page | Locator, s: string) => p.getByText(s, { exact: true }).first()
export async function click(p: Page | Locator, s: string) {
  if (process.env.RADLOOP_TEST_CHROME) await ('page' in p ? p.page() : p).bringToFront()
  await text(p, s).click()
}
export const modal = (page: Page) => page.locator('.arco-modal:visible').last()
export const drawer = (page: Page) => page.locator('.arco-drawer:visible').last()
export const row = (page: Page, s: string) => page.locator('tbody tr').filter({ hasText: s }).first()
export const nav = (page: Page, s: string) => click(page.locator('.main-menu'), s)
export async function confirm(page: Page, content?: string) {
  const dialog = modal(page)
  await expect(dialog).toBeVisible()
  if (content) await dialog.locator('textarea').first().fill(content)
  await dialog.locator('.arco-btn-primary').last().click()
  await expect(dialog).toBeHidden()
}
export async function login(page: Page, num: number) {
  await page.goto('/')
  await click(page, '演示体验')
  await page.locator('.demo-accounts button').nth(num).click()
  await page.waitForURL(/\/(doctor|patient|nurse|admin)$/)
  await expect(page.locator('main h1').first()).toBeVisible()
}
export async function logout(page: Page) {
  if (await page.locator('.bottom-nav').count()) await click(page.locator('.bottom-nav'), '我的')
  else await page.getByLabel('账号菜单').click()
  if (await page.locator('.bottom-nav').count()) await click(page.locator('main'), '退出登录')
  else await page.getByRole('menuitem', { name: '退出登录', exact: true }).click()
  await page.waitForURL(/login/, { timeout: 8000 })
}
export async function select(page: Page, loc: Locator, label: string) {
  if (process.env.RADLOOP_TEST_CHROME) await page.bringToFront()
  await loc.click()
  await page.locator('.arco-select-option:visible').filter({ hasText: label }).first().click()
}
export async function date(loc: Locator, value: string) {
  await loc.click()
  await loc.fill(value)
  await loc.press('Enter')
}
export function track(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (e) => {
    if (e.type() === 'error' && !e.text().includes('Failed to load resource'))
      errors.push(e.text().slice(0, 500))
  })
  return errors
}
export async function publish(page: Page) {
  await click(page, '新建病例单')
  await select(page, page.locator('.arco-select').first(), '林女士')
  await select(page, page.locator('.arco-select').nth(1), 'R1 ·')
  await page.locator('.arco-select-option:visible').filter({ hasText: 'M1 ·' }).click()
  await page.locator('#opinion_input').fill('正式提前至 9 月，复查原目标。')
  await click(page, '预览')
  await expect(modal(page)).toContainText('2026 年 9 月')
  await confirm(page)
  await click(page, '确认发布')
  await confirm(page)
  await expect(text(page, '病例单详情')).toBeVisible()
}
export async function scan(page: Page, kind: string, reload = false) {
  await nav(page, 'AI 智能核查')
  await click(page, '开始核查')
  await page.waitForURL(/job=/)
  if (reload) {
    const url = page.url()
    await page.reload()
    expect(page.url()).toBe(url)
  }
  await expect(page.getByText(/已处理 \d+ 份文档/)).toBeVisible()
  const record = page.locator('tbody tr').filter({ hasText: '林女士' }).filter({ hasText: kind }).first()
  await click(record, '核查详情')
  await expect(text(page, '原始文档与引用证据')).toBeVisible()
}
export async function assign(page: Page) {
  await click(page, '分派护士')
  await select(page, modal(page).locator('.arco-select'), '李护士')
  await confirm(page)
  await expect(text(page, '科室值守队列')).toBeVisible()
}
export async function accept(page: Page) {
  await nav(page, '随访任务')
  await click(page, '林女士')
  await click(page, '签收任务')
  await confirm(page)
  await expect(text(page, '登记预约')).toBeVisible()
}
export async function upload(page: Page, code: string) {
  await click(page, '上传报告')
  await click(page, '填入 ' + code + ' 样本')
  await expect(text(page, code + '.txt')).toBeVisible()
  await click(page, code + '.txt')
  await expect(modal(page)).toContainText('肺')
  await modal(page).locator('.arco-modal-close-icon').click()
  await click(page, '提交材料')
  if (code === 'R2') {
    await expect(modal(page)).toContainText('请核实本次检查')
    await confirm(page)
  }
  await expect(page).toHaveURL(/patient\/followups\//)
}
export async function checkMaterials(page: Page) {
  await nav(page, '报告管理')
  await click(row(page, '林女士'), '核对材料')
  await click(page, '核对材料')
  await click(modal(page), '身份匹配，检查项目、日期及材料完整')
  await confirm(page)
  await click(page, '提交医生审核')
  await confirm(page)
  await expect(text(page, '提交医生审核')).toHaveCount(0)
}
