import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { click, confirm, date, nav, select, track } from '../e2e/actions'
import { login, openRecord, sign, verifyLedger } from './actions'

function example(name: 'empty' | 'schedule') {
  return JSON.parse(readFileSync('../inference/examples/inputs/' + name + '.json', 'utf8')).documents[0]
    .text
}

// In replay mode an isolated test gateway serves the previously observed empty
// response. No Playwright request supplies a result, approval or business state.
test('成功的空提取可直接查证，管理员无候选语义', async ({ page: doc, context }) => {
  const replay = process.env.RADLOOP_TEST_MODE === 'empty-replay'
  test.skip(!replay && process.env.RADLOOP_TEST_MODE !== 'fixture')
  const admin = await context.newPage()
  const errors = [track(doc), track(admin)]
  await login(doc, 'doc')
  await openRecord(doc, { name: '虚构温女士', number: 'F-MISSING-32', phone: '13900000345' })
  await expect(doc.locator('main')).toContainText('台账未核实或不可用')
  const original = replay
    ? '薄层重建见右肺上叶结节，左侧胸膜局部增厚。\n建议于2026年9月复查胸部 CT，重点对照右肺上叶结节。'
    : example('empty')
  await sign(doc, 'EMPTY', original)
  await click(doc, '查看处理进度与待办')
  const progress = doc.locator('.note-box').filter({ hasText: 'EMPTY' })
  await expect(progress).toContainText('AI 未提取到明确候选，请核对原文中的随访要求', { timeout: 20000 })
  await expect(progress).toContainText('人工制定计划')
  await expect(progress).not.toContainText('自动分析失败')
  await click(doc, '未提取到候选的报告')
  const current = doc.locator('tbody tr').filter({ hasText: 'EMPTY · V1' })
  await expect(current).toContainText('虚构温女士')
  await expect(current).toContainText('未记录本版计划决定')
  await expect(current).toContainText('在办任务 0 项')
  await click(current, '核对原文')
  await expect(doc.locator('.report-paper')).toContainText(original)
  await expect(doc.locator('.report-review')).toContainText('AI 未提取到明确候选')
  await expect(doc.locator('.report-paper mark')).toHaveCount(0)
  await expect(doc.locator('main')).toContainText('未见直接引用本版报告的计划')
  await click(doc, '人工制定计划')
  await expect(doc.locator('main')).toContainText('原始证据 · EMPTY · V1')
  await expect(doc.locator('main')).toContainText(original)
  await expect(doc.getByPlaceholder('具体部位和定位信息')).toHaveValue('右肺上叶结节')
  await expect(doc.getByPlaceholder('请输入复查项目')).toHaveValue('')
  await expect(doc.getByPlaceholder('请选择复查月份')).toHaveValue('')
  await expect(doc.locator('main')).not.toContainText('登记并发布给患者')
  await nav(doc, 'AI 智能核查')
  const row = doc.locator('tbody tr').filter({ hasText: '未提取到候选' })
  await expect(row).toHaveCount(1, { timeout: 20000 })
  await click(row, '核对原文')
  await expect(doc.locator('main')).toContainText('未提取到相关候选，请核对原文。')
  await expect(doc.locator('main')).not.toContainText('模型服务暂不可用')
  await click(doc, '查看档案与报告')
  await expect(doc.locator('main')).toContainText('EMPTY')
  if (replay) {
    await click(doc, '新建随访计划')
    await select(doc, doc.locator('.arco-select').nth(1), 'EMPTY')
    await select(doc, doc.locator('.arco-select').nth(2), '右肺上叶结节')
    await doc.getByPlaceholder('请输入复查项目').fill('胸部 CT')
    await date(doc.getByPlaceholder('请选择复查月份'), '2026-09')
    await doc.getByPlaceholder('请填写正式复查要求').fill('携带前片复查')
    await click(doc, '仅确认计划')
    await click(doc, '登记任务')
    await confirm(doc)
    await expect(doc.locator('main')).toContainText('待分派')
  }
  await login(admin, 'manager')
  await nav(admin, 'AI 推理中心')
  await expect(admin.locator('main')).toContainText('推理任务队列')
  await expect(admin.locator('main')).toContainText('校验保存次数含空结果')
  await expect(admin.locator('main')).not.toContainText(/未提取到候选|核对原文|右肺上叶|虚构温女士/)
  expect(errors.flat()).toEqual([])
})

test('同一漏登事项两窗同时登记，一次双击也只能发送一个命令', async ({ page: doc, context }) => {
  test.skip(process.env.RADLOOP_TEST_MODE !== 'fixture')
  const other = await context.newPage()
  const errors = [track(doc), track(other)]
  await login(doc, 'doc')
  await openRecord(doc, { name: '虚构柏女士', number: 'F-CONCURRENT-07', phone: '13900000346' })
  await verifyLedger(doc)
  await expect(doc.locator('main')).toContainText('台账来源可用')
  await expect(doc.locator('main')).toContainText('覆盖范围按目标和建议时段分别核实')
  await sign(doc, 'R1', example('schedule'))
  await nav(doc, '待办事项')
  await click(doc, '已提取候选的报告')
  const search = doc.getByPlaceholder('姓名、报告编号或原文关键词')
  await search.fill('左肺下叶')
  await click(doc, '查询')
  // 不同档案可有同号、同版的报告，核对当前患者的原件。
  const reportRow = doc.locator('tbody tr').filter({ hasText: '虚构柏女士' }).filter({ hasText: 'R1 · V1' })
  await expect(reportRow).toContainText('候选 1 项，仍需核对原文')
  await click(reportRow, '核对原文')
  await expect(doc.locator('.report-paper')).toContainText('左肺下叶结节仅记录')
  const candidate = doc.locator('.candidate-row')
  await expect(candidate).toHaveCount(1)
  await expect(candidate).toContainText('右肺上叶结节')
  await expect(candidate).toContainText('2026 年 10 月')
  await expect(doc.locator('.report-paper mark')).toHaveText(example('schedule').split('\n')[1])
  await click(candidate, '定位原句')
  await expect(doc.locator('.report-paper mark')).toBeFocused()
  await expect(doc.locator('.report-review')).toContainText('仍可能漏项')
  await expect(doc.getByText('人工制定计划', { exact: true })).toBeVisible()
  await doc.getByRole('button', { name: '返回列表' }).click()
  await expect(search).toHaveValue('左肺下叶')
  expect(decodeURIComponent(doc.url())).not.toContain('左肺下叶')
  await expect(reportRow).toHaveCount(1)
  await click(doc, '重置')
  await expect(search).toHaveValue('')
  await nav(doc, '待办事项')
  const issue = doc.locator('main a').filter({ hasText: '疑似漏登' }).filter({ hasText: '10 月' })
  await expect(issue).toHaveCount(1, { timeout: 20000 })
  await issue.click()
  await click(doc, '制定随访计划')
  const requirement = '两窗同一安排，携带实际原件。'
  await doc.getByPlaceholder('请填写正式复查要求').fill(requirement)
  await login(other, 'doc')
  await other.goto(doc.url())
  await other.getByPlaceholder('请填写正式复查要求').fill(requirement)
  const pages = [doc, other]
  for (const p of pages) {
    await expect(p.locator('main')).toContainText('立即发布前核对')
    await expect(p.locator('main')).toContainText('先由科室值守')
    await expect(p.locator('main')).toContainText('仅确认计划将建立院内轮次')
  }
  const arrivals: { url: string; version: number; tab: number }[] = []
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const match = '**/api/v1/audit-findings/*/registration'
  for (const [tab, page] of pages.entries()) {
    await page.route(match, async (route) => {
      const r = route.request()
      arrivals.push({ url: r.url(), version: r.postDataJSON().expectedVersion, tab })
      await gate
      await route.continue()
    })
  }
  const replies = Promise.all(pages.map((p) => p.waitForResponse(match, { timeout: 25000 })))
  const buttons = pages.map((p) => p.getByRole('button', { name: '登记并发布给患者' }))
  try {
    await Promise.all([buttons[0].dblclick(), buttons[1].click()])
    await expect.poll(() => arrivals.length).toBe(2)
    for (const button of buttons) await expect(button).toBeDisabled()
  } finally {
    release()
  }
  const responses = await replies
  expect(responses.map((r) => r.status()).sort()).toEqual([200, 409])
  expect(new Set(arrivals.map((r) => r.url)).size).toBe(1)
  expect(new Set(arrivals.map((r) => r.version)).size).toBe(1)
  expect(arrivals.map((r) => r.tab).sort()).toEqual([0, 1])
  const conflict = responses.findIndex((r) => r.status() === 409)
  const refusal = await responses[conflict].json()
  expect(refusal.code).toBe('STATE_CONFLICT')
  expect(refusal.message).toContain('核查事项已变化')
  await expect(pages[conflict].locator('main')).toContainText('计划依据已更新')
  await expect(buttons[conflict]).toBeDisabled()
  await expect(pages[1 - conflict].locator('main')).toContainText('已公开')
  expect(errors.flat()).toEqual([])
})

test('发布校验未通过，修订后按回车只确认院内计划', async ({ page: doc }) => {
  test.skip(process.env.RADLOOP_TEST_MODE !== 'fixture')
  const errors = track(doc)
  await login(doc, 'doc')
  await openRecord(doc, { name: '虚构魏女士', number: 'F-EDIT-21', phone: '13900000941' })
  await verifyLedger(doc)
  await sign(doc, 'EDIT-21', example('schedule'))
  await click(doc, '查看处理进度与待办')
  const progress = doc.locator('.note-box').filter({ hasText: 'EDIT-21' })
  await expect(progress).toContainText('1 项待核实', { timeout: 20000 })
  await click(progress, '核实依据')
  await click(doc, '制定随访计划')
  const writes: string[] = []
  doc.on('request', (req) => {
    if (req.method() === 'POST') writes.push(new URL(req.url()).pathname)
  })
  await click(doc, '登记并发布给患者')
  await expect(doc.locator('main')).toContainText('请填写此项')
  expect(writes).toEqual([])
  await doc.getByPlaceholder('请填写正式复查要求').fill('请带原件。')
  await date(doc.getByPlaceholder('请选择复查月份'), '2026-11')
  await doc.getByPlaceholder('可填写与原建议不同的原因或核实经过').fill('院内复核调整复查时间')
  await doc.getByPlaceholder('请输入复查项目').press('Enter')
  await expect(doc.locator('main')).toContainText('先登记任务，再发布给患者')
  await expect(doc.locator('main')).toContainText('11 月')
  const basis = doc.locator('article').filter({ hasText: '本版计划依据' })
  await expect(basis).toContainText('10 月')
  await basis.locator('a').click()
  const history = doc.locator('.round-summary')
  await expect(history).toContainText('11 月')
  await expect(history).toContainText('未登记任务')
  await expect(doc.locator('.candidate-row')).toContainText('10 月')
  await expect(doc.locator('.report-paper mark')).toHaveText(example('schedule').split('\n')[1])
  await click(doc.locator('.candidate-row'), '定位原句')
  await expect(doc.locator('.report-paper mark')).toBeFocused()
  expect(writes).toEqual(['/api/v1/followup-plans'])
  expect(errors).toEqual([])
})

test('多份签署版需指定依据，切换时只带入各自原句和医生编辑内容', async ({ page: doc }) => {
  test.skip(process.env.RADLOOP_TEST_MODE !== 'fixture')
  const errors = track(doc)
  await login(doc, 'doc')
  await openRecord(doc, { name: '虚构黎女士', number: 'F-CHOICE-23', phone: '13900000943' })
  await verifyLedger(doc)
  const { documents } = JSON.parse(readFileSync('../inference/examples/inputs/formal.json', 'utf8'))
  await sign(doc, 'R1', documents[0].text)
  await sign(doc, 'R2', documents[0].text)
  await sign(doc, 'M1', documents[1].text, true)
  await nav(doc, '待办事项')
  const issue = doc
    .locator('main tbody tr')
    .filter({ hasText: '虚构黎女士' })
    .locator('a')
    .filter({ hasText: '多条建议存在冲突' })
  await expect(issue).toHaveCount(1, { timeout: 20000 })
  await issue.click()
  const card = doc.locator('.evidence-doc').filter({ hasText: 'M1' })
  const href = await card.getByRole('link').getAttribute('href')
  const version = new URL(href!, doc.url()).searchParams.get('versionId')
  expect(version).toBeTruthy()
  const jump = doc.locator('a[href^="#evidence-"]').first()
  await jump.press('Enter')
  const mark = doc.locator('mark:focus')
  await expect(mark).toBeInViewport()
  expect(
    await mark.evaluate((el) => {
      const first = Array.from(el.getClientRects()).find((r) => r.width)!
      return el.contains(document.elementFromPoint(first.x + first.width / 2, first.y + first.height / 2))
    }),
  ).toBe(true)
  await click(doc, '制定随访计划')
  const source = doc.locator('.arco-select').nth(1)
  await expect(source.getByPlaceholder('请选择计划依据')).toBeVisible()
  await expect(doc.locator('main')).toContainText('待选依据')
  const exam = doc.getByPlaceholder('请输入复查项目')
  const month = doc.getByPlaceholder('请选择复查月份')
  const note = doc.getByPlaceholder('可填写与原建议不同的原因或核实经过')
  const requirement = doc.getByPlaceholder('请填写正式复查要求')
  await select(doc, source, 'R2 · V1')
  await expect(doc.locator('mark')).toContainText('10 月')
  await exam.fill('右侧复查 CT')
  await date(month, '2026-10')
  await note.fill('按 R2 原建议')
  await requirement.fill('带上次原件')
  await select(doc, source, 'M1 · V1')
  await expect(doc.locator('mark').first()).toContainText('9 月')
  for (const field of [exam, month, note, requirement]) await expect(field).toHaveValue('')
  await exam.fill('胸部 CT')
  await date(month, '2026-09')
  await note.fill('复核会诊后采用 M1')
  await requirement.fill('按会诊建议复查')
  await select(doc, source, 'R2 · V1')
  await expect(exam).toHaveValue('右侧复查 CT')
  await expect(month).toHaveValue('2026-10')
  await expect(note).toHaveValue('按 R2 原建议')
  await select(doc, source, 'M1 · V1')
  await expect(exam).toHaveValue('胸部 CT')
  await expect(month).toHaveValue('2026-09')
  await expect(note).toHaveValue('复核会诊后采用 M1')
  await expect(requirement).toHaveValue('按会诊建议复查')
  const saved = doc.waitForResponse(
    (r) => r.url().endsWith('/followup-plans') && r.request().method() === 'POST',
  )
  await click(doc, '仅确认计划')
  const response = await saved
  expect(response.status()).toBe(200)
  expect(response.request().postDataJSON().plan.sourceVersionId).toBe(version)
  await expect(doc.locator('main')).toContainText('先登记任务，再发布给患者')
  expect(errors).toEqual([])
})
