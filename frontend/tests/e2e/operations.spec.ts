import { test, expect } from '@playwright/test'
import { click, confirm, drawer, login, logout, modal, nav, row, text, track } from './actions'
test('护士交接确认前后切换权限，操作记录与通知保留', async ({ page }) => {
  const errors = track(page)
  await login(page, 1)
  await nav(page, '任务交接')
  await click(page, '我发起的')
  await click(row(page, '姚明远'), '交接详情')
  await expect(drawer(page)).toContainText('李护士 继续负责')
  await page.locator('.arco-drawer-close-icon').click()
  await nav(page, '随访任务')
  await page.getByPlaceholder('患者、目标或检查项目').fill('姚明远')
  await click(page, '查询')
  await click(row(page, '姚明远'), '查看')
  const taskURL = page.url()
  await expect(page.locator('main')).toContainText('您仍负责本任务')
  await logout(page)
  await login(page, 2)
  await nav(page, '任务交接')
  await click(page, '待我接收')
  await click(row(page, '姚明远'), '交接详情')
  await click(drawer(page), '接受交接')
  await confirm(page)
  await nav(page, '随访任务')
  await click(row(page, '姚明远'), '查看')
  await expect(page.locator('main')).toContainText('当前责任周护士')
  await logout(page)
  await login(page, 1)
  await page.goto(taskURL)
  await expect(text(page, '没有访问权限')).toBeVisible()
  await page.getByLabel('消息中心').click()
  await expect(page.locator('.message-item').first()).toContainText('接受交接')
  expect(errors).toEqual([])
})
test('管理设置持久化、关闭 AI、CSV 导入、失败详情和重试', async ({ page }) => {
  await login(page, 4)
  await nav(page, '系统设置')
  const ai = page.locator('.arco-card').filter({ hasText: '启用智能核查' }).locator('.arco-switch')
  await ai.click()
  await click(page, '保存设置')
  await expect(text(page, '系统设置已保存')).toBeVisible()
  await page.reload()
  await expect(ai).not.toHaveClass(/checked/)
  await nav(page, '数据管理')
  await click(page, '导入数据')
  await modal(page)
    .locator('textarea')
    .fill(
      'number,code,exam,date,content,hospital,roundId\nRL-10001,X8,胸部 CT,2026-04-01,原始报告,市中心医院,\nRL-90000,X7,CT,2026-04-01,复查,市中心医院,',
    )
  await confirm(page)
  await click(row(page, '手动导入.csv'), '批次详情')
  await expect(drawer(page)).toContainText('档案编号不存在')
  await click(drawer(page), '重试失败记录')
  await confirm(page)
  await expect(page.locator('tbody tr').filter({ hasText: '手动导入.csv' })).toHaveCount(2)
  await logout(page)
  await login(page, 0)
  await expect(page.getByRole('button', { name: '开始智能核查' })).toBeDisabled()
  await nav(page, 'AI 智能核查')
  await expect(page.getByRole('button', { name: '开始核查' })).toBeDisabled()
  await nav(page, '随访管理')
  await click(page, '林女士')
  await click(page, '登记任务')
  await confirm(page)
  await expect(text(page, '分派护士')).toBeVisible()
})
test('模拟关闭的离线页面，500 与可重试错误状态', async ({ page }) => {
  const host = 'http://127.0.0.1:15175'
  const api = 'http://127.0.0.1:19741/api/v1'
  const headers = {
    'access-control-allow-origin': host,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': '*',
  }
  await page.route(api + '/**', async (route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (request.url().endsWith('/auth/login'))
      return route.fulfill({
        headers,
        json: { requestId: 'test-id', data: { token: 'test-only', expiresAt: '2099-12-31T00:00:00Z' } },
      })
    await new Promise((r) => setTimeout(r, 450))
    return route.fulfill({
      status: 500,
      headers,
      json: { requestId: 'failure', code: 'INTERNAL_ERROR', message: '测试服务故障', fieldErrors: {} },
    })
  })
  await page.goto(host)
  await page.getByPlaceholder('请输入员工账号').fill('test')
  await page.getByPlaceholder('请输入密码').fill('fake-test-only')
  await click(page, '登录')
  await expect(page.getByRole('status', { name: '正在加载' })).toBeVisible()
  await expect(text(page, '服务不可用')).toBeVisible()
  const retry = page.waitForRequest((r) => r.url().endsWith('/auth/me') && r.method() === 'GET')
  await click(page, '重新加载')
  await retry
  await expect(text(page, '测试服务故障')).toBeVisible()
})

test('授权科室移交主管责任，双身份员工切换后仅能访问被授权范围', async ({ page }) => {
  await login(page, 0)
  await nav(page, '患者管理')
  await click(row(page, '林女士'), '查看档案')
  const patientURL = page.url()
  await click(page, '变更主管医生')
  await modal(page).locator('.arco-select').click()
  await page.locator('.arco-select-option:visible').filter({ hasText: '赵医生' }).first().click()
  await confirm(page, '临时门诊轮换')
  await expect(text(page, '没有访问权限')).toBeVisible()
  await expect(page.locator('.arco-timeline')).toHaveCount(0)
  await expect(page.locator('main')).not.toContainText('林女士')
  await logout(page)
  await page.getByPlaceholder('请输入员工账号').fill('zhao')
  await page.getByPlaceholder('请输入密码').fill('Radloop8')
  await click(page, '登录')
  await expect(page.locator('main h1')).toHaveText('医生工作台')
  await nav(page, '患者管理')
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await click(row(page, '林女士'), '查看档案')
  await expect(page.locator('.arco-timeline')).toContainText('临时门诊轮换')
  await expect(text(page, '变更主管医生')).toHaveCount(0)
  await page.getByLabel('账号菜单').click()
  await page.getByRole('menuitem', { name: '切换为护士' }).click()
  await expect(page.locator('main h1')).toHaveText('护士工作台')
  await page.goto(patientURL)
  await expect(text(page, '没有访问权限')).toBeVisible()
  await page.goto('/nurse/patients/' + patientURL.split('/').at(-1))
  await expect(text(page, '没有访问权限')).toBeVisible()
})
test('管理端重置密码后员工活动会话失效，重新认证强制修改密码', async ({ page, context }) => {
  const admin = await context.newPage()
  await login(page, 2)
  await login(admin, 4)
  await nav(admin, '用户管理')
  await click(row(admin, '周护士'), '重置密码')
  await modal(admin).locator('input').fill('Reset9999')
  await confirm(admin)
  await expect(page.locator('.arco-alert')).toContainText('登录会话已过期')
  await page.getByPlaceholder('请输入员工账号').fill('zhou')
  await page.getByPlaceholder('请输入密码').fill('Reset9999')
  await click(page, '登录')
  await expect(text(page, '设置新密码')).toBeVisible()
})

test('值守护士催办签收后，责任护士收到通知并签收，事项从队列移除', async ({ page }) => {
  await login(page, 2)
  await nav(page, '随访任务')
  await click(page, '科室值守')
  await click(row(page, 'RL-10004'), '催办签收')
  await confirm(page)
  await page.locator('.arco-drawer-close-icon').click()
  await logout(page)
  await login(page, 1)
  await page.getByLabel('消息中心').click()
  await page.locator('.message-item').filter({ hasText: '科室值守催办' }).first().click()
  await click(modal(page), '查看相关记录')
  await click(page, '签收任务')
  await confirm(page)
  await expect(text(page, '登记预约')).toBeVisible()
  await nav(page, '随访任务')
  await click(page, '科室值守')
  await expect(drawer(page)).toContainText('RL-10005')
  await expect(drawer(page)).not.toContainText('RL-10004')
})

test('关闭模拟时丢失响应，自动和手动重试复用同一写请求幂等键', async ({ page }) => {
  const keys: string[] = []
  const host = 'http://127.0.0.1:15175'
  const headers = {
    'access-control-allow-origin': host,
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': '*',
  }
  await page.route('http://127.0.0.1:19741/api/v1/auth/login', async (route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    keys.push(request.headers()['idempotency-key'])
    if (keys.length <= 2) return route.abort('failed')
    return route.fulfill({
      status: 401,
      headers,
      json: {
        code: 'BAD_CREDENTIALS',
        message: '测试凭证不匹配',
        requestId: 'request-401',
        fieldErrors: {},
      },
    })
  })
  await page.goto(host)
  await page.getByPlaceholder('请输入员工账号').fill('test-user')
  await page.getByPlaceholder('请输入密码').fill('test-only')
  await click(page, '登录')
  await expect(page.locator('.arco-alert')).toContainText('服务不可用')
  await click(page, '登录')
  await expect(page.locator('.arco-alert')).toContainText('测试凭证不匹配')
  expect(keys).toHaveLength(3)
  expect(keys[0]).toBeTruthy()
  expect(new Set(keys).size).toBe(1)
  await page.getByPlaceholder('请输入密码').fill('other-value')
  await click(page, '登录')
  await expect.poll(() => keys.length).toBe(4)
  expect(keys[3]).not.toBe(keys[0])
})

test('同一来源由演示模式改为 HTTP 时清理遗留模拟注册，隔离旧会话', async ({ page }) => {
  const host = 'http://127.0.0.1:15175'
  await page.goto(host)
  await expect(text(page, '欢迎登录')).toBeVisible()
  await page.evaluate(async () => {
    sessionStorage.setItem('radloop.demo.session', 'test-demo-only')
    await navigator.serviceWorker.register('/mockServiceWorker.js')
    await navigator.serviceWorker.ready
  })
  const requests: string[] = []
  page.on('request', (r) => requests.push(r.url()))
  await page.reload()
  await expect(text(page, '欢迎登录')).toBeVisible()
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistrations().then((r) => r.length))).toBe(
    0,
  )
  expect(requests.some((url) => url.endsWith('/auth/me'))).toBe(false)
})
