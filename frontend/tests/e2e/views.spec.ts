import { expect, test, type Page } from '@playwright/test'
import { login, logout, click, nav, text, track, row, modal, select, confirm, drawer } from './actions'
const sizes = [
  [1920, 1080],
  [1440, 900],
  [1366, 768],
  [390, 844],
  [360, 800],
]
async function fit(page: Page) {
  await page.evaluate(() => document.fonts.ready)
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
    .toBeLessThanOrEqual(1)
  if ((page.viewportSize()?.width ?? 0) >= 1366) {
    const unreadable = await page
      .locator('.table-panel td.arco-table-td .arco-table-cell')
      .evaluateAll((cells) => {
        const issues: string[] = []
        for (const cell of cells) {
          const value = cell.textContent?.trim()
          if (!value || !cell.clientWidth) continue
          const actionWrapped = [...cell.querySelectorAll('a,button')].some(
            (el) =>
              el.getClientRects().length > 1 || el.getBoundingClientRect().width > cell.clientWidth + 2,
          )
          const shortText =
            cell.childElementCount === 0 &&
            /^(?:\d{4}-\d\d-\d\d(?: \d\d:\d\d)?|[A-Za-z0-9_-]{4,15}|\d+ \/ \d+)$/.test(value)
          const range = document.createRange()
          range.selectNodeContents(cell)
          const wrapped =
            shortText && new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1
          if (actionWrapped || wrapped || cell.scrollWidth > cell.clientWidth + 1) issues.push(value)
        }
        return issues
      })
    expect(unreadable).toEqual([])
  }
  await expect(page.getByText('服务不可用', { exact: true })).toHaveCount(0)
  await expect(page.getByText('页面或记录不存在', { exact: true })).toHaveCount(0)
}
for (const [width, height] of sizes)
  test('登录和四端布局 ' + width + '×' + height, async ({ page }, info) => {
    const errors = track(page)
    await page.setViewportSize({ width, height })
    await page.goto('/')
    await expect(text(page, '欢迎登录')).toBeVisible()
    await fit(page)
    await page.screenshot({ path: info.outputPath('login.png') })
    for (const [index, name] of [
      [0, 'doctor'],
      [1, 'nurse'],
      [3, 'patient'],
      [4, 'admin'],
    ] as const) {
      await login(page, index)
      if (index !== 3) {
        await expect(page.locator('.metric')).toHaveCount(6)
        await page.locator('[role=img] svg').first().waitFor({ state: 'attached' })
        if (width > 940) {
          await page.getByLabel('切换导航').click()
          await expect(page.locator('.staff')).toHaveClass(/collapsed/)
          await page.getByLabel('切换导航').click()
        } else {
          await page.getByLabel('切换导航').click()
          await expect(drawer(page).locator('.main-menu')).toBeVisible()
          await expect(drawer(page).locator('.side-logo')).toBeFocused()
          await page.keyboard.press('Escape')
          await expect(drawer(page)).toHaveCount(0)
        }
      } else await expect(page.locator('.bottom-nav a')).toHaveCount(4)
      await page.waitForTimeout(540)
      await fit(page)
      await page.screenshot({ path: info.outputPath(name + '.png') })
      await logout(page)
    }
    expect(errors).toEqual([])
  })
for (const index of [0, 1, 4])
  test('菜单导航、页面加载与窄屏横向边界 ' + index, async ({ page }) => {
    const errors = track(page)
    await login(page, index)
    const items = await page.locator('.main-menu .arco-menu-item').allTextContents()
    expect(items.length).toBe(index === 0 ? 8 : index === 1 ? 9 : 10)
    for (const name of items.slice(1)) {
      await nav(page, name.trim())
      await page.waitForTimeout(300)
      await expect(page.locator('.staff-content h1')).toBeVisible()
      await expect(page.locator('main .arco-result')).toHaveCount(0)
      if (index === 1 && name.trim() === '报告管理')
        await expect(page.locator('tbody tr').first()).toContainText('核对材料')
      await fit(page)
      await page.setViewportSize({ width: 360, height: 800 })
      await fit(page)
      await page.setViewportSize({ width: 1366, height: 768 })
    }
    expect(errors).toEqual([])
  })
test('列表筛选、空状态、重置、分页、患者档案各项、越权和 404', async ({ page }) => {
  await login(page, 0)
  await nav(page, '患者管理')
  await expect(page.locator('tbody tr')).toHaveCount(10)
  await page.locator('.arco-pagination-item').filter({ hasText: /^2$/ }).first().click()
  await expect(page.locator('tbody')).not.toContainText('林女士')
  await page.getByPlaceholder('姓名、档案编号或手机号').fill('无人匹配')
  await click(page, '查询')
  await expect(text(page, '暂无相关记录')).toBeVisible()
  await click(page, '重置')
  await page.getByPlaceholder('姓名、档案编号或手机号').fill('林女士')
  await click(page, '查询')
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await click(row(page, '林女士'), '查看档案')
  for (const name of ['基本信息', '病例单', '检查报告', '随访计划', '预约记录', '回访反馈', 'AI 核查']) {
    await click(page.locator('.arco-tabs-header-wrapper').first(), name)
    await expect(page.locator('.arco-tabs-content').first()).toBeVisible()
  }
  await page.goto('/admin/users')
  await expect(text(page, '没有访问权限')).toBeVisible()
  await page.goto('/doctor/no-such-page')
  await expect(text(page, '页面或记录不存在')).toBeVisible()
})
test('新增员工、首次改密、修改权限、停用', async ({ page }) => {
  await login(page, 4)
  await nav(page, '用户管理')
  await click(page, '新建员工账号')
  await page.getByPlaceholder('请输入员工姓名').fill('马医生')
  await page.getByPlaceholder('设置登录账号').fill('madoctor')
  await select(page, drawer(page).locator('.arco-select').first(), '放射科')
  await select(page, drawer(page).locator('.arco-select').last(), '医生')
  await page.getByPlaceholder('设置至少 8 位临时密码').fill('Test8888')
  await click(page, '创建账号')
  await expect(drawer(page)).toHaveCount(0)
  await click(row(page, 'madoctor'), '权限分配')
  await select(page, drawer(page).locator('.arco-select').nth(1), '新建及编辑病例单')
  await drawer(page).locator('.arco-drawer-footer .arco-btn-primary').click()
  await expect(drawer(page)).toHaveCount(0)
  await logout(page)
  await page.getByPlaceholder('请输入员工账号').fill('madoctor')
  await page.getByPlaceholder('请输入密码').fill('Test8888')
  await click(page, '登录')
  await expect(text(page, '设置新密码')).toBeVisible()
  await page.getByPlaceholder('请输入原密码').fill('Test8888')
  await page.getByPlaceholder('至少 8 位字符').fill('New88888')
  await page.getByPlaceholder('请再次输入新密码').fill('New88888')
  await click(page, '确认修改')
  await expect(page.locator('main h1')).toHaveText('医生工作台')
  await expect(text(page, '新建病例单')).toHaveCount(0)
  await page.goto('/doctor/cases/new')
  await expect(text(page, '没有访问权限')).toBeVisible()
  await logout(page)
  await login(page, 4)
  await nav(page, '用户管理')
  await click(row(page, 'madoctor'), '停用')
  await confirm(page)
  await expect(row(page, 'madoctor')).toContainText('已停用')
  await logout(page)
  await page.getByPlaceholder('请输入员工账号').fill('madoctor')
  await page.getByPlaceholder('请输入密码').fill('New88888')
  await click(page, '登录')
  await expect(page.locator('.arco-alert')).toContainText('账号已停用')
})
test('患者注册、验证码错误、档案绑定失败与成功、消息已读', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/login')
  await click(page, '患者登录')
  await click(page, '患者注册')
  await page.getByPlaceholder('请输入档案上的姓名').fill('林女士')
  await page.getByPlaceholder('请输入手机号').fill('13900000001')
  await click(page, '获取验证码')
  const hint = page.getByText(/演示验证码/)
  await expect(hint).toBeVisible()
  const code = (await hint.innerText()).match(/\d{6}/)![0]
  await page.getByPlaceholder('请输入验证码').fill('000000')
  await click(page, '注册并绑定档案')
  await expect(page.locator('.arco-alert').first()).toContainText('验证码错误')
  await page.getByPlaceholder('请输入验证码').fill(code)
  await click(page, '注册并绑定档案')
  await page.getByPlaceholder('请输入档案编号').fill('RL-10001')
  await page.getByPlaceholder('请输入绑定码').fill('wrong')
  await click(page, '确认绑定')
  await expect(page.locator('.arco-message-wrapper').first()).toContainText('不匹配')
  await page.getByPlaceholder('请输入绑定码').fill('RL2026')
  await click(page, '确认绑定')
  await expect(text(page, '林女士，您好')).toBeVisible()
  await click(page.locator('.bottom-nav'), '消息')
  await page.locator('.message-item').first().click()
  await expect(modal(page)).toBeVisible()
  await click(modal(page), '关闭')
  await expect(page.locator('.message-item.unread')).toHaveCount(0)
})
test('关闭 Mock 时请求独立配置地址并显示连接错误', async ({ page }) => {
  const seen: string[] = []
  page.on('request', (request) => seen.push(request.url()))
  await page.goto('http://127.0.0.1:15175/')
  await expect(text(page, '欢迎登录')).toBeVisible()
  await expect(text(page, '演示体验')).toHaveCount(0)
  await page.getByPlaceholder('请输入员工账号').fill('chen')
  await page.getByPlaceholder('请输入密码').fill('Radloop8')
  await click(page, '登录')
  await expect(page.locator('.arco-alert')).toContainText('服务不可用')
  expect(seen).toContain('http://127.0.0.1:19741/api/v1/auth/login')
  expect(seen.some((url) => /mocks\/|mockServiceWorker/.test(url))).toBe(false)
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistrations().then((r) => r.length))).toBe(
    0,
  )
  await expect(page).toHaveURL(/login/)
})
