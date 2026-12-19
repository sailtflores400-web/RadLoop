import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { click, modal, confirm, select, date, nav, track } from '../e2e/actions'
import { openRecord, login, fit } from './actions'

test('T2/T5 导入独立预约、跨行原文与明确版本的会诊，拒绝错版行', async ({ page: doc }) => {
  test.skip(process.env.RADLOOP_TEST_MODE !== 'fixture')
  const errors = track(doc)
  await doc.setViewportSize({ width: 1180, height: 700 })
  await login(doc, 'docb')
  const number = 'F-IMPORT'
  await openRecord(doc, { number, name: '虚构导入样例', phone: '139' + '0'.repeat(6) + '31' })
  const targetId = (await doc.locator('main').innerText()).match(/T-[a-f0-9]{12}/)?.[0]
  expect(targetId).toBeTruthy()
  const m = modal(doc)
  await click(doc, '核实执行台账')
  await select(doc, m.locator('.arco-select').first(), '右肺上叶结节')
  await m.getByPlaceholder('请输入核验来源').fill('虚构导入核对来源')
  await date(m.locator('.arco-picker input').first(), '2026-01-01')
  await date(m.locator('.arco-picker input').last(), '2026-12-31')
  await select(doc, m.locator('.arco-select').last(), '来源正常')
  await confirm(doc)
  await nav(doc, '患者管理')
  await click(doc, '数据导入')
  async function submit(kind: string, name: string, csv: string) {
    await click(doc, '导入数据')
    if (kind !== '检查报告') await select(doc, m.locator('.arco-select'), kind)
    await m
      .locator('input[type=file]')
      .setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await expect(m.locator('textarea')).toHaveValue(csv)
    await click(m, '开始导入')
    await expect(doc.locator('main')).toContainText(name)
  }
  const docs = JSON.parse(readFileSync('../inference/examples/inputs/formal.json', 'utf-8')).documents
  await submit(
    '预约',
    'booking.csv',
    'number,targetIdentifier,code,exam,hospital,date,slot\n' +
      [number, targetId, 'B1', '胸部 CT', '虚构协作医院', '2026-09-10', '10:00'].join(','),
  )
  const cols = 'number,targetIdentifier,code,exam,hospital,date,signedAt,content'
  const data = (i: number, code: string) =>
    [
      number,
      targetId,
      code,
      '胸部 CT',
      '虚构协作医院',
      docs[i].date,
      docs[i].date + 'T11:00:00+08:00',
      '"' + docs[i].text + '"',
    ].join(',')
  await submit('检查报告', 'original.csv', cols + '\n' + data(0, 'R1'))
  await submit(
    '会诊意见',
    'consult.csv',
    cols +
      ',parentCode,parentVersion,confirmed\n' +
      data(1, 'M1') +
      ',R1,2,true\n' +
      data(1, 'M1') +
      ',R1,1,true',
  )
  await expect(doc.locator('main')).toContainText('部分失败')
  await expect(doc.locator('main')).toContainText('成功 1 / 2 行')
  await nav(doc, '待办事项')
  await expect(doc.locator('main')).toContainText('9 月', { timeout: 20000 })
  await doc.locator('main a').filter({ hasText: '疑似漏登' }).first().click()
  await expect(doc.locator('mark').filter({ hasText: '9 月' })).toHaveCount(1)
  await expect(doc.locator('mark').filter({ hasText: '10 月' })).toHaveCount(1)
  await expect(doc.locator('main')).toContainText('虚构协作医院')
  await expect(doc.locator('main')).toContainText('虚构导入核对来源')
  await fit(doc)
  expect(errors).toEqual([])
})
