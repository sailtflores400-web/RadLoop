import { checklist, checkpoint } from './checklist'
import { expect, test } from '@playwright/test'
import { click, confirm, date, modal, nav, select, track } from '../e2e/actions'
import { fit, login, openRecord, verifyLedger } from './actions'

test('SGLang · 同一签发版本按两个已关联目标分别核对证据和月份', async ({ page: doc }) => {
  test.skip(process.env.RADLOOP_TEST_MODE !== 'sglang')
  const errors = track(doc)
  await login(doc, 'doc')
  await openRecord(doc, { name: '虚构盛女士', number: 'F-MULTI-04', phone: '13900000343' })
  const right = '右肺上叶结节'
  const left = '左肺下叶结节'
  await click(doc, '建立随访目标')
  const m = modal(doc)
  await m.getByPlaceholder('请输入对象名称').fill(left)
  await confirm(doc, '虚构第二目标，单独随访')
  const end = checklist ? '2027-12-31' : '2026-12-31'
  await verifyLedger(doc, right, end)
  await verifyLedger(doc, left, end)
  await click(doc, '录入签署报告')
  await m.getByPlaceholder('请输入文档编号').fill('TWO')
  const targets = m.locator('.arco-select').nth(1)
  await select(doc, targets, right)
  await doc.locator('.arco-select-option:visible').filter({ hasText: left }).first().click()
  await m.getByPlaceholder('请输入检查项目').fill('胸部 CT')
  await m.getByPlaceholder('请输入检查医院').fill('虚构院')
  await date(m.locator('.arco-picker input'), '2026-04-02')
  await m.getByPlaceholder('YYYY-MM-DDTHH:mm:ss+08:00').fill('2026-04-02T10:30:00+08:00')
  await confirm(
    doc,
    checklist
      ? '右肺上叶结节建议2027年1月复查胸部 CT。左肺下叶结节建议2027年4月复查低剂量胸部 CT。'
      : '建议2026年9月复查胸部 CT，观察右肺上叶结节。另建议2026年10月复查胸部 CT，检查左肺下叶结节。',
  )
  await nav(doc, '待办事项')
  const items = doc.locator('main a').filter({ hasText: '疑似漏登' })
  await expect(items).toHaveCount(2, { timeout: 80000 })
  const expected = checklist
    ? [
        [left, '4月', '2027-04', '低剂量胸部 CT'],
        [right, '1月', '2027-01', '胸部 CT'],
      ]
    : [
        [left, '10月', '2026-10', '胸部 CT'],
        [right, '9月', '2026-09', '胸部 CT'],
      ]
  for (const [label, month, value, exam] of expected) {
    await items.filter({ hasText: month }).click()
    await expect(doc.locator('mark')).toHaveCount(1)
    await expect(doc.locator('mark')).toContainText(label)
    await expect(doc.locator('mark')).toContainText(month)
    await expect(doc.locator('mark')).toContainText(exam)
    await checkpoint(doc, 'B10 ' + label + ' ' + month + ' ' + exam)
    await click(doc, '制定随访计划')
    await expect(doc.getByPlaceholder('具体部位和定位信息')).toHaveValue(label)
    await expect(doc.getByPlaceholder('请输入复查项目')).toHaveValue(exam)
    await expect(doc.getByPlaceholder('请选择复查月份')).toHaveValue(value)
    await expect(doc.locator('main')).toContainText('请对照原文确认或修正')
    await fit(doc)
    await nav(doc, '待办事项')
  }
  expect(errors).toEqual([])
})
