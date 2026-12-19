import { test, expect } from '@playwright/test'
import { click, modal, select, date, track, confirm } from '../e2e/actions'
import { openRecord, login, fit } from './actions'

test('T3 逐字原文长度按码点校验，签发和更正不可截尾', async ({ page: doc }) => {
  test.skip(process.env.RADLOOP_TEST_MODE !== 'manual')
  const errors = track(doc)
  await login(doc, 'doc')
  await openRecord(doc, { name: '虚构长文测试', number: 'F-UNICODE', phone: '139' + '0'.repeat(6) + '83' })
  await click(doc, '录入签署报告')
  const m = modal(doc)
  await m.getByPlaceholder('请输入文档编号').fill('LONG-TEXT')
  await select(doc, m.locator('.arco-select').nth(1), '右肺上叶结节')
  await m.getByPlaceholder('请输入检查项目').fill('胸部 CT')
  await m.getByPlaceholder('请输入检查医院').fill('虚构院')
  const day = '2026-01-10'
  await date(m.locator('.arco-picker input'), day)
  await m.getByPlaceholder('YYYY-MM-DDTHH:mm:ss+08:00').fill(day + 'T10:30:00+08:00')
  const start = '  🫁原件第一段。\n'
  const end = '\n右肺上叶结节本次未评价。  '
  const source = start + '甲'.repeat(5000 - Array.from(start + end).length) + end
  const area = m.locator('textarea').first()
  await area.fill(source + '乙')
  expect(Array.from(await area.inputValue()).length).toBe(5001)
  await m.locator('.arco-btn-primary').click()
  await expect(m).toContainText('最多 5000 个字符')
  await area.fill(source)
  expect((await area.inputValue()) === source).toBe(true)
  const signed = doc.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/documents'),
  )
  await confirm(doc)
  const { data } = await (await signed).json()
  await doc.goto('/doctor/reports/' + data.id)
  await expect(doc.locator('main')).toContainText('右肺上叶结节本次未评价。')
  await click(doc, '更正报告')
  expect((await area.inputValue()) === source).toBe(true)
  await m.locator('textarea').nth(1).fill('核对尾句标点')
  const second = source.replace('第一段', '第二段')
  await confirm(doc, second)
  await doc.reload()
  await click(doc, '更正报告')
  expect((await area.inputValue()) === second).toBe(true)
  await fit(doc)
  expect(errors).toEqual([])
})
