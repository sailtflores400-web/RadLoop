import { expect, test } from '@playwright/test'
import { click, confirm, date, modal, select, track } from '../e2e/actions'
import { login, openRecord, sign } from './actions'

test('多条匹配预约必须可由主管选择，同一项目仅空格不同', async ({ page: doc }) => {
  test.skip(process.env.RADLOOP_TEST_MODE !== 'manual')
  const errors = track(doc)
  await login(doc, 'doc')
  await openRecord(doc, { name: '虚构乔女士', number: 'F-CHOOSE-03', phone: '13900000831' })
  await sign(doc, 'SELECT-1', '右肺上叶结节建议2026年9月复查胸部 CT。')
  const m = modal(doc)
  for (const [code, exam, day] of [
    ['A', '胸部 CT', '2026-09-10'],
    ['B', '胸部CT', '2026-09-11'],
    ['C', '低剂量胸部 CT', '2026-09-12'],
    ['D', '胸部　CT', '2026-10-01'],
  ]) {
    await click(doc, '录入独立预约')
    await select(doc, m.locator('.arco-select').first(), '右肺上叶结节')
    await m.getByPlaceholder('请输入外部预约号').fill(code)
    await m.getByPlaceholder('请输入检查项目').fill(exam)
    await m.getByPlaceholder('请输入检查医院').fill('虚构检查中心')
    await date(m.locator('.arco-picker input'), day)
    await m.getByPlaceholder('请输入时段').fill('10:00')
    await confirm(doc)
  }
  await click(doc, '新建随访计划')
  await select(doc, doc.locator('.arco-select').nth(1), 'SELECT-1')
  await select(doc, doc.locator('.arco-select').nth(2), '右肺上叶结节')
  await doc.getByPlaceholder('请输入复查项目').fill('胸部 CT')
  await date(doc.getByPlaceholder('请选择复查月份'), '2026-09')
  await doc.getByPlaceholder('请填写正式复查要求').fill('请核对预约单')
  const lookups: string[] = []
  doc.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/v1/appointments') lookups.push('list')
    if (url.searchParams.get('includeBookingChoices') === '1') lookups.push('choices')
  })
  await click(doc, '仅确认计划')
  await click(doc, '登记任务')
  await expect(m).toContainText('2 条匹配预约')
  await expect(m).toContainText('核实匹配预约')
  const registration = doc.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/followup-tasks'),
  )
  await m.locator('.arco-btn-primary').click()
  const response = await registration
  expect(response.status()).toBe(409)
  expect((await response.json()).code).toBe('AMBIGUOUS_BOOKING')
  await expect(m).toContainText('存在多个匹配预约')
  await click(m, '取消')
  await expect(m).toBeHidden()
  await expect(doc.getByText('核实匹配预约', { exact: true })).toBeVisible()
  await click(doc, '核实匹配预约')
  await m.locator('.arco-select').click()
  const choices = doc.locator('.arco-select-option:visible')
  await expect(choices).toHaveCount(2)
  await expect(choices.filter({ hasText: '09-12' })).toHaveCount(0)
  expect(lookups).toContain('choices')
  expect(lookups).not.toContain('list')
  await choices.filter({ hasText: '09-11' }).click()
  await confirm(doc, '已确认采用第二份预约')
  await click(doc, '登记任务')
  await expect(m).toContainText('2026-09-11')
  // Lose the first successful response *after* the real API transaction commits.
  const attempts: { key: string; body: string | null }[] = []
  await doc.route('**/api/v1/followup-tasks', async (route) => {
    const req = route.request()
    if (req.method() !== 'POST') return route.continue()
    attempts.push({ key: req.headers()['idempotency-key'], body: req.postData() })
    if (attempts.length > 1) return route.continue()
    const committed = await route.fetch()
    expect(committed.status()).toBe(200)
    await committed.dispose()
    await route.abort('failed')
  })
  await confirm(doc)
  expect(attempts).toHaveLength(2)
  expect(attempts[0].key).toBeTruthy()
  expect(attempts[1]).toEqual(attempts[0])
  await expect(doc.locator('main')).toContainText('2026-09-11')
  await expect(doc.locator('main')).toContainText('待分派')
  expect(errors).toEqual([])
})
