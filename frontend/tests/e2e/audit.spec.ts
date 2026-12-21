import { test, expect } from '@playwright/test'
import {
  click,
  confirm,
  date,
  drawer,
  login,
  logout,
  modal,
  nav,
  row,
  select,
  text,
  track,
} from './actions'

test('推理离开页面停止轮询、刷新复用原任务、失败重试与独立报告补登', async ({ page }) => {
  const errors = track(page)
  let submissions = 0,
    reads = 0
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (path === '/api/v1/audit-jobs' && r.method() === 'POST') submissions++
    if (path.startsWith('/api/v1/audit-jobs') && r.method() === 'GET') reads++
  })
  await login(page, 0)
  await nav(page, 'AI 智能核查')
  // Only freeze Date in this mock. Real timers must still poll while the
  // queue is visible, and stop after navigation even on a slow runner.
  const submitted = Date.now()
  await page.clock.setFixedTime(submitted)
  await click(page, '开始核查')
  await page.waitForURL(/job=/)
  await expect(page.locator('main')).toContainText('正在核查')
  const task = page.locator('main .arco-alert').filter({ hasText: '核查任务' })
  await expect(task).toContainText('排队中')
  await page.clock.setFixedTime(submitted + 1000)
  await expect(task).toContainText('运行中')
  const url = page.url()
  await nav(page, '患者管理')
  await expect(page.locator('tbody tr')).toHaveCount(10)
  const left = reads
  await page.waitForTimeout(2800)
  expect(reads).toBe(left)
  await page.clock.setFixedTime(submitted + 3000)
  await page.goto(url)
  await expect(page.locator('main')).toContainText('已处理')
  expect(submissions).toBe(1)
  await click(row(page, '推理服务连接超时'), '重试')
  await confirm(page)
  await expect.poll(() => page.url()).not.toBe(url)
  await expect(page.locator('main')).toContainText('正在核查')
  await expect(task).toContainText('排队中')
  await page.clock.setFixedTime(submitted + 4000)
  await expect(task).toContainText('运行中')
  await page.clock.setFixedTime(submitted + 6000)
  await expect(page.locator('main')).toContainText('已处理 2 份文档')
  await click(page.locator('.arco-tabs-header-title').filter({ hasText: '疑似漏登' }), '疑似漏登')
  await click(row(page, '杜若琳'), '核查详情')
  await expect(page.locator('main')).toContainText('独立签发报告')
  await click(page, '制定随访计划')
  await date(page.getByPlaceholder('请选择复查月份'), '2027-05')
  await page.getByPlaceholder('请填写正式复查要求').fill('依据原始签发资料人工核对')
  await click(page, '仅确认计划')
  await expect(page.locator('main')).toContainText('2027 年 5 月')
  await click(page, '登记任务')
  await confirm(page)
  await expect(text(page, '分派护士')).toBeVisible()
  await nav(page, 'AI 智能核查')
  await page.getByPlaceholder('搜索患者、档案或证据').fill('杜若琳')
  await click(page, '查询')
  await expect(text(page, '暂无相关记录')).toBeVisible()
  expect(errors).toEqual([])
})
test('交接被拒后可再发起并撤销，原责任护士保有操作权限', async ({ page }) => {
  await login(page, 2)
  await nav(page, '任务交接')
  await click(row(page, '姚明远'), '交接详情')
  await click(drawer(page), '拒绝交接')
  await confirm(page, '排班冲突')
  await expect(drawer(page)).toContainText('李护士 继续负责')
  await page.locator('.arco-drawer-close-icon').click()
  await logout(page)
  await login(page, 1)
  await nav(page, '随访任务')
  await page.getByPlaceholder('患者、目标或检查项目').fill('姚明远')
  await click(page, '查询')
  await click(row(page, '姚明远'), '查看')
  await click(page, '申请交接')
  await select(page, modal(page).locator('.arco-select'), '周护士')
  await modal(page).getByPlaceholder('请输入交接原因').fill('调整排班后再次申请')
  await modal(page).getByPlaceholder('请输入已完成工作').fill('已安排预约')
  await modal(page).getByPlaceholder('请输入剩余工作').fill('提醒复查')
  await confirm(page)
  await click(page, '撤销交接')
  await confirm(page)
  await expect(text(page, '申请交接')).toBeVisible()
  await expect(text(page, '回访登记')).toBeVisible()
  await nav(page, '任务交接')
  await expect(page.locator('tbody tr').filter({ hasText: '姚明远' })).toHaveCount(2)
})
test('验证码登录与人工服务入口，退出后清除会话', async ({ page }) => {
  await page.goto('/')
  await click(page, '忘记密码？')
  await expect(modal(page)).toContainText('联系医院系统管理员')
  await modal(page).locator('.arco-btn-primary').click()
  await click(page, '患者登录')
  await page.getByPlaceholder('请输入手机号').fill('13800000001')
  await click(page, '获取验证码')
  const hint = page.getByText(/演示验证码/)
  await expect(hint).toBeVisible()
  const code = (await hint.innerText()).match(/\d{6}/)![0]
  await expect(page.getByText(/秒后重发/)).toBeVisible()
  await page.getByPlaceholder('请输入验证码').fill(code)
  await click(page, '登录')
  await expect(text(page, '林女士，您好')).toBeVisible()
  await click(page.locator('.bottom-nav'), '我的')
  await click(page, '医护人员')
  await expect(modal(page)).toContainText('陈医生')
  await modal(page).locator('.arco-modal-close-icon').click()
  await click(page, '隐私说明')
  await expect(modal(page)).toContainText('本地模拟环境')
  await modal(page).locator('.arco-btn-primary').click()
  await logout(page)
  await page.goto('/patient')
  await expect(text(page, '欢迎登录')).toBeVisible()
})
