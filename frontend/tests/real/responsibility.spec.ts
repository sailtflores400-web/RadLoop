import { expect, test, type Page } from '@playwright/test'
import { click, confirm, drawer, modal, select, date, nav, row, track } from '../e2e/actions'
import { fit, login, openRecord, sign, newStaff } from './actions'

test('T4 真实值守、拒收回队、双停用、限制协调和主管移交', async ({ page: admin, context }) => {
  test.skip(process.env.RADLOOP_TEST_MODE !== 'manual')
  const [author, employee, coordinator, duty, other] = await Promise.all(
    Array.from({ length: 5 }, () => context.newPage()),
  )
  const errors = [admin, author, employee, coordinator, duty, other].map(track)
  const profile = { name: '虚构值守患者', number: 'F-COORD-4307', phone: '139' + '0'.repeat(6) + '73' }
  await coordinator.setViewportSize({ width: 1180, height: 700 })
  await login(admin, 'manager')
  await nav(admin, '用户管理')
  const doctorLogin = await newStaff(admin, 'rotate_doc', '虚构协作医生', '医生')
  const nurseLogin = await newStaff(admin, 'rotate_rn', '虚构换班护士', '护士')
  await doctorLogin(author)
  await nurseLogin(employee)
  await openRecord(author, profile)
  const archive = author.url()
  await sign(author, 'COORD1', '虚构签署内容。')
  await click(author, '新建随访计划')
  await select(author, author.locator('.arco-select').nth(1), 'COORD1')
  await select(author, author.locator('.arco-select').nth(2), '右肺上叶结节')
  await author.getByPlaceholder('请输入复查项目').fill('胸部 CT')
  await date(author.getByPlaceholder('请选择复查月份'), '2027-03')
  await author.getByPlaceholder('请填写正式复查要求').fill('虚构交接安排')
  await click(author, '仅确认计划')
  await click(author, '登记任务')
  await confirm(author)
  await click(author, '分派护士')
  await select(author, modal(author).locator('.arco-select'), '虚构乙护士')
  await confirm(author)
  await click(author, '发布安排')
  await confirm(author)
  await expect(author.locator('main')).toContainText('已公开')
  const round = author.url()
  await login(duty, 'nurseb')
  await nav(duty, '随访任务')
  await click(duty, '拒收')
  await confirm(duty, '排班冲突')
  await click(duty, '科室值守')
  await expect(drawer(duty)).toContainText('4307')
  await expect(drawer(duty)).not.toContainText(profile.name)
  await expect(drawer(duty)).not.toContainText('右肺上叶')
  await click(drawer(duty), '催办分派')
  await confirm(duty)
  await duty.keyboard.press('Escape')
  await expect(author.locator('main')).toContainText('待科室协调人重派')
  await expect(author.getByRole('button', { name: '重新分派' })).toHaveCount(0)
  await login(coordinator, 'docb')
  await nav(coordinator, '患者管理')
  const queue = () => coordinator.locator('.between').filter({ hasText: '档案尾号 4307' })
  const reassign = async (to: string) => {
    await click(queue(), '重新分派')
    await select(coordinator, modal(coordinator).locator('.arco-select'), to)
    await confirm(coordinator, '值守协调重新分派')
  }
  await expect(queue()).toContainText('退回值守')
  await expect(coordinator.locator('main')).not.toContainText(profile.name)
  await reassign('虚构换班护士')
  await nav(employee, '随访任务')
  await expect(employee.getByRole('button', { name: '科室值守' })).toHaveCount(0)
  await click(employee, '签收任务')
  await confirm(employee)
  await click(employee, profile.name)
  await expect(employee.locator('main')).toContainText('虚构交接安排')
  const disable = async (username: string, active: Page) => {
    await admin.reload()
    await click(row(admin, username), '停用')
    await confirm(admin)
    await expect(active).toHaveURL(/login/, { timeout: 15000 })
    await expect(active.locator('body')).not.toContainText(profile.name)
  }
  await disable('rotate_doc', author)
  await expect(queue()).toContainText('指定主管')
  await expect(coordinator.locator('main')).not.toContainText(profile.name)
  await click(queue(), '指定主管')
  await select(coordinator, modal(coordinator).locator('.arco-select'), '虚构乙医生')
  await confirm(coordinator, '主管离岗，承接在办任务')
  await expect(coordinator.locator('main')).toContainText(profile.name)
  await disable('rotate_rn', employee)
  await expect(queue()).toContainText('退回值守')
  await reassign('虚构乙护士')
  await duty.goto('/nurse/tasks')
  await click(duty, '签收任务')
  await confirm(duty)
  await click(duty, profile.name)
  await expect(duty.locator('main')).toContainText('虚构交接安排')
  await coordinator.goto(archive)
  await click(coordinator, '变更主管医生')
  await select(coordinator, modal(coordinator).locator('.arco-select'), '虚构甲医生')
  await confirm(coordinator, '授权主管轮替')
  await expect(coordinator.locator('main')).toContainText('没有访问权限', { timeout: 15000 })
  await expect(coordinator.locator('main')).not.toContainText(profile.name)
  await login(other, 'doc')
  await other.goto(round)
  await expect(other.locator('main')).toContainText('虚构乙护士')
  await expect(other.locator('main')).toContainText('已公开')
  await other.goto(archive)
  await expect(other.locator('main')).toContainText('授权主管轮替')
  await fit(coordinator)
  expect(errors.flat()).toEqual([])
})

test('责任记录先失权时，原主管档案和报告计划只自动拒绝一次，主动重试仍重新鉴权', async ({
  page: doc,
  context,
}) => {
  test.skip(process.env.RADLOOP_TEST_MODE !== 'manual')
  const [draft, next] = await Promise.all([context.newPage(), context.newPage()])
  const errors = [doc, draft, next].map(track)
  const profile = { name: '虚构季女士', number: 'F-TRANSFER-810', phone: '13900000810' }
  await login(doc, 'doc')
  await openRecord(doc, profile)
  const archive = doc.url()
  await sign(doc, 'TRANSFER-1', '虚构移交前的签署记录。')
  await click(doc, '检查报告')
  await click(doc, 'TRANSFER-1')
  const report = doc.url()
  await login(draft, 'doc')
  await draft.goto(report)
  await click(draft, '人工制定计划')
  const form = draft.getByPlaceholder('请填写正式复查要求')
  await form.fill('交接前未提交的要求')
  await login(next, 'docb')
  await doc.goto(archive)
  await expect(doc.locator('main')).toContainText('建档')
  const detail = '/api/v1/patients/' + archive.split('/').at(-1)
  const review = '/api/v1/reports/' + report.split('/').at(-1)
  // Let the authorized server decide both reads. Deliver the history refusal
  // first, even if the archive response arrives first on a fast machine.
  const history = doc.waitForResponse(
    (r) => new URL(r.url()).pathname === detail + '/responsibilities' && r.status() === 403,
  )
  await doc.route('**' + detail, async (route) => {
    const response = await route.fetch()
    if (response.status() === 403) await history
    await route.fulfill({ response })
  })
  const counts = { archive: 0, draft: 0 }
  const pages = [
    [doc, detail, 'archive'],
    [draft, review, 'draft'],
  ] as const
  for (const [page, path, key] of pages) {
    page.on('response', (r) => {
      if (new URL(r.url()).pathname === path && r.status() === 403) counts[key]++
    })
  }
  async function transfer(page: Page, to: string) {
    await click(page, '变更主管医生')
    await select(page, modal(page).locator('.arco-select'), to)
    await confirm(page, '虚构轮换记录')
    await expect(page.locator('main')).toContainText('没有访问权限', { timeout: 18000 })
    await expect(page.locator('main')).not.toContainText(profile.name)
  }
  await transfer(doc, '虚构乙医生')
  await history
  await draft.bringToFront()
  await expect(draft.locator('main')).toContainText('没有访问权限', { timeout: 18000 })
  await expect(draft.locator('main')).not.toContainText('虚构移交前的签署记录')
  await expect(form).toHaveCount(0)
  await expect.poll(() => counts.archive).toBeGreaterThan(0)
  expect(counts).toEqual({ archive: 1, draft: 1 })
  for (const [page, path] of pages) {
    const denied = page.waitForResponse((r) => new URL(r.url()).pathname === path && r.status() === 403)
    await click(page, '重新加载')
    await denied
  }
  expect(counts).toEqual({ archive: 2, draft: 2 })
  await next.goto(archive)
  await transfer(next, '虚构甲医生')
  await click(doc, '重新加载')
  await expect(doc.locator('main')).toContainText(profile.name)
  await click(draft, '重新加载')
  await expect(form).toHaveValue('')
  expect(errors.flat()).toEqual([])
})
