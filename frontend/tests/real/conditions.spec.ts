import { expect, test } from '@playwright/test'
import { nav, track } from '../e2e/actions'
import { bind, login, openRecord, sign } from './actions'
import { checklist, checkpoint } from './checklist'

test.skip(!checklist, '仅独立清单实测，使用本机 SGLang')

test('新表达的独立报告保留月份和定位，未知台账不得提示漏登', async ({ page: doc, context }) => {
  const profile = { name: '虚构蓝女士', number: 'F-NEW-25', phone: '13900000841' }
  const patient = await context.newPage()
  const errors = [doc, patient].map(track)
  await login(doc, 'doc')
  await openRecord(doc, profile)
  await bind(patient, doc, profile)
  const original = '🔎 虚构影像随访记录。为跟踪右肺上叶结节，请在2026年9月安排胸部 CT 复查。'
  let start = 0
  doc.on('request', (r) => {
    if (r.url().endsWith('/documents') && r.method() === 'POST') start = Date.now()
  })
  await sign(doc, 'R1', original)
  await nav(doc, '待办事项')
  const issue = doc.locator('main a').filter({ hasText: '台账覆盖待核实' })
  await expect(issue).toHaveCount(1, { timeout: 85000 })
  expect(start).toBeGreaterThan(0)
  console.log('全新报告提交', start, '待办可见', Date.now())
  await issue.click()
  await expect(doc.locator('mark')).toHaveText('为跟踪右肺上叶结节，请在2026年9月安排胸部 CT 复查。')
  await expect(doc.locator('main')).toContainText('精确到月')
  await expect(doc.locator('main')).toContainText('暂未关联正式计划与轮次')
  await expect(doc.locator('main')).not.toContainText('疑似漏登')
  await checkpoint(doc, 'B01 新措辞与 Unicode 高亮')
  expect(errors.flat()).toEqual([])
})

test('带前提的相对范围须人工核实，无具体月份或日期', async ({ page: doc }) => {
  const errors = track(doc)
  await login(doc, 'doc')
  await openRecord(doc, { name: '虚构秋女士', number: 'F-CONDITIONS', phone: '13900000842' })
  const line = '若咳嗽持续，建议6至8周后复查胸部 CT，重点对照右肺上叶结节。'
  await sign(doc, 'LIMIT', line + '请携带旧片。')
  await nav(doc, '待办事项')
  const entry = doc.locator('main a').filter({ hasText: '建议或目标关联待核实' })
  await expect(entry).toHaveCount(1, { timeout: 85000 })
  await entry.click()
  await expect(doc.locator('mark').filter({ hasText: '若咳嗽持续' })).toContainText(line)
  await expect(doc.locator('main')).toContainText('请携带旧片')
  await expect(doc.locator('main')).toContainText('暂未关联正式计划与轮次')
  const candidate = doc.locator('.note-box').filter({ hasText: '复查时间' })
  await expect(candidate).toContainText('6至8周')
  await expect(candidate).toContainText(/限定.*咳嗽持续/)
  await expect(candidate).toContainText(/日期范围|相对时间/)
  await expect(candidate).not.toContainText(/精确到月|精确到日/)
  await checkpoint(doc, 'B10 条件和相对范围')
  expect(errors).toEqual([])
})
