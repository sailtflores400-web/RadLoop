import { checklist, checkpoint } from './checklist'
import { expect, test } from '@playwright/test'
import { click, confirm, drawer, modal, nav, select, track } from '../e2e/actions'
import { bind, fit, login, openRecord, sign, verifyLedger } from './actions'

test.skip(process.env.RADLOOP_TEST_MODE !== 'sglang', '需要独立本机 SGLang 服务')

test('SGLang · 独立原件、核实台账、医生登记、护士签收和患者回执', async ({
  page: doc,
  context,
  browser,
}) => {
  const original = checklist
    ? '胸部薄层扫描示右肺上叶结节，左肺下叶少许纤维条索。本次建议于2026年9月复查胸部 CT，重点对照右肺上叶结节。'
    : '薄层重建见右肺上叶结节，左侧胸膜局部增厚。\n建议于2026年9月复查胸部 CT，重点对照右肺上叶结节。'
  const profile = { name: '虚构岑女士', number: 'F-CLINIC-01', phone: '13900000341' }
  const [patient, nurse, admin] = await Promise.all([
    context.newPage(),
    context.newPage(),
    context.newPage(),
  ])
  const errors = [doc, patient, nurse, admin].map(track)
  const internal = '院内复核定位信息，增加携带前片要求'
  const instruction = '请携带既往片，到院时一并提供。'
  async function inspect(label: string, sent: number) {
    const response = admin.waitForResponse((r) => r.url().endsWith('/system/monitor'))
    if (label === '初值') {
      await login(admin, 'manager')
      await nav(admin, 'AI 推理中心')
    } else await admin.reload()
    const { data } = await (await response).json()
    expect(JSON.stringify(data)).not.toMatch(
      /右肺上叶|左肺下叶|虚构岑女士|逐项勾对记录|messages|choices|127\.0\.0\.1/,
    )
    expect(data.activity).toMatchObject({
      sent,
      attempts: sent,
      modelReplies: sent,
      responses: sent,
      retries: 0,
    })
    console.log('监控', label, Date.now(), JSON.stringify(data.activity))
  }
  const unexpected: number[] = []
  const writes: string[] = []
  context.on('response', (response) => {
    const path = new URL(response.url()).pathname
    if (!path.startsWith('/api/v1/')) return
    if (!response.ok()) unexpected.push(response.status())
    if (response.request().method() === 'POST') writes.push(path.split('/')[3] + ' ' + response.status())
  })
  await doc.bringToFront()
  await login(doc, 'doc')
  await openRecord(doc, profile)
  const archive = doc.url()
  await bind(patient, doc, profile)
  if (checklist) {
    await inspect('初值', 0)
    await checkpoint(admin, 'D03 提交前')
    await doc.bringToFront()
  }
  let start = 0
  doc.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/documents')) start = Date.now()
  })
  await sign(doc, 'R1', original)
  await expect(doc.getByText('查看处理进度与待办')).toBeVisible()
  await nav(doc, '待办事项')
  const main = doc.locator('main')
  await expect(main.getByRole('status')).toContainText('R1')
  await expect(main).not.toContainText('暂无相关记录')
  await expect(main).toContainText('台账覆盖待核实', { timeout: 80000 })
  expect(start).toBeGreaterThan(0)
  console.log('原件提交', start, '待办可见', Date.now())
  console.log('Chrome', browser.version(), '从报告提交到待办可见 ms', Date.now() - start)
  await expect(main).not.toContainText('疑似漏登')
  await main.locator('a').filter({ hasText: '台账覆盖待核实' }).first().click()
  await expect(main).toContainText('版本 V1')
  await expect(main.locator('mark').filter({ hasText: '2026年9月' })).toBeVisible()
  await expect(main).toContainText('尚未核实覆盖范围')
  await expect(main).toContainText('原文中的复查建议明确对应右肺上叶结节')
  await expect(main).toContainText('SGLang 协议提取候选')
  await expect(main).not.toContainText('仅为测试候选')
  if (checklist) {
    await checkpoint(doc, 'B01 台账未知')
    await inspect('未知', 1)
    for (const [end, source, expected] of [
      ['2026-08-31', '覆盖不全', '覆盖不完整'],
      ['2026-12-31', '来源不可用', '台账不可用'],
    ]) {
      const prior = doc.url()
      await click(doc, '核对档案与台账')
      await verifyLedger(doc, '右肺上叶结节', end, source)
      await nav(doc, '待办事项')
      const current = main.locator('a').filter({ hasText: '台账覆盖待核实' })
      await expect(current).toHaveCount(1, { timeout: 20000 })
      await expect(current).not.toHaveAttribute('href', new URL(prior).pathname, { timeout: 20000 })
      await expect(main).not.toContainText('疑似漏登')
      await current.click()
      await expect(main).toContainText(expected)
      await expect(main).toContainText('原文中的复查建议明确对应右肺上叶结节')
      await expect(main).toContainText('虚构影像科逐项勾对记录')
      await checkpoint(doc, 'B02 ' + source)
      await inspect(source, 1)
    }
  }
  await click(doc, '核对档案与台账')
  await expect(doc).toHaveURL(archive)
  await verifyLedger(doc)
  await nav(doc, '待办事项')
  await expect(main).toContainText('疑似漏登', { timeout: 20000 })
  if (checklist) {
    for (let i = 0; i < 2; i++) {
      await doc.reload()
      await expect(main.locator('a').filter({ hasText: '疑似漏登' })).toHaveCount(1)
    }
    await checkpoint(doc, 'B02 覆盖充分且无有效任务')
    await inspect('充分覆盖及两次刷新', 1)
    await doc.bringToFront()
  }
  await main.locator('a').filter({ hasText: '疑似漏登' }).first().click()
  await expect(main).toContainText('已覆盖建议时段')
  await expect(main).toContainText('原文中的复查建议明确对应右肺上叶结节')
  await expect(main).toContainText('虚构影像科逐项勾对记录')
  await expect(main.locator('mark').filter({ hasText: '2026年9月' })).toBeVisible()
  await expect(main).toContainText('精确到月')
  await fit(doc)
  await click(doc, '制定随访计划')
  await expect(doc.getByPlaceholder('请选择复查月份')).toHaveValue('2026-09')
  await expect(doc.getByPlaceholder('请输入复查项目')).toHaveValue('胸部 CT')
  await doc.getByPlaceholder('请填写正式复查要求').fill(instruction)
  await doc.getByPlaceholder('可填写与原建议不同的原因或核实经过').fill(internal)
  await checkpoint(doc, 'B03 公开要求和院内依据分开')
  await click(doc, '登记并发布给患者')
  await expect(main).toContainText('已公开')
  const rid = doc.url().split('/').at(-1)!
  await checkpoint(doc, 'B03 已公开，科室值守')
  await click(doc, '分派护士')
  await select(doc, modal(doc).locator('.arco-select'), '虚构甲护士')
  await confirm(doc)

  await nurse.bringToFront()
  await login(nurse, 'nurse')
  await nav(nurse, '随访任务')
  await expect(nurse.locator('main')).not.toContainText(/右肺上叶|左肺下叶|13900000341|胸部薄层/)
  await expect(nurse.locator('main')).toContainText('待我签收 · 1 项')
  await expect(nurse.locator('main')).toContainText('暂未接手在办任务')
  await checkpoint(nurse, 'B04 签收前最小摘要')
  await click(nurse, '签收任务')
  await confirm(nurse)
  await expect(nurse.locator('main')).toContainText('我负责的任务')
  await expect(nurse.locator('main')).not.toContainText('待我签收')
  await click(nurse, profile.name)
  await expect(nurse).toHaveURL(new RegExp(rid + '$'))
  await expect(nurse.locator('main')).toContainText('右肺上叶结节')
  await patient.bringToFront()
  await patient.reload()
  const detailResponse = patient.waitForResponse(
    (r) => r.url().endsWith('/rounds/' + rid) && r.request().method() === 'GET',
  )
  await click(patient, '查看复查详情')
  await expect(patient).toHaveURL(new RegExp(rid + '$'))
  await expect(patient.locator('main')).not.toContainText(/疑似漏登|逐项勾对记录|SGLang/)
  const detail = JSON.stringify((await (await detailResponse).json()).data)
  expect(detail).toContain(instruction)
  expect(detail).not.toContain(internal)
  expect(detail).not.toMatch(
    /逐项勾对记录|SGLang|疑似漏登|院内复核|薄层扫描|胸膜局部|radloop-extract|modelReplies/i,
  )
  await expect(patient.locator('main')).toContainText(instruction)
  await expect(patient.locator('main')).not.toContainText(internal)
  await checkpoint(patient, 'B04 当前发布详情')
  await click(patient, '确认收到安排')
  await confirm(patient)
  await expect(patient.locator('main')).toContainText('已确认收到本版安排')
  await fit(patient)
  await patient.goto('/patient/messages')
  const release = patient.locator('.message-item').filter({ hasText: '复查安排已确认收到' })
  await expect(release).toHaveCount(1)
  await expect(release).not.toContainText('待确认')
  await fit(patient)
  await patient.goto('/patient/feedback')
  await patient.getByPlaceholder('请输入想向医生或护士反馈的问题').fill('已收到，复查时携带前片。')
  await click(patient, '发送反馈')
  await nurse.bringToFront()
  await nav(nurse, '患者反馈')
  await expect(nurse.locator('main')).toContainText('已收到，复查时携带前片。')

  if (checklist) {
    await click(nurse, '查看详情')
    await click(drawer(nurse), '回复患者')
    await confirm(nurse, '已核对收到的反馈，请按公开安排准备。')
    await expect(patient.locator('main')).toContainText('已核对收到的反馈', { timeout: 18000 })
    await checkpoint(patient, 'B04 反馈闭环')
    await nav(doc, '待办事项')
    await expect(doc.locator('main')).not.toContainText('疑似漏登')
    await inspect('登记并回复后', 1)
  } else {
    await login(admin, 'manager')
    await nav(admin, 'AI 推理中心')
  }
  await admin.bringToFront()
  await expect(admin.locator('main')).toContainText('SGLang')
  await expect(admin.locator('main')).toContainText('radloop-extract-')
  await expect(admin.locator('main')).toContainText('健康 · 最近推理成功')
  await expect(admin.locator('main')).toContainText('已发出 1 次，收到响应 1 次')
  await expect(admin.locator('main')).toContainText('1 条关联决定')
  await expect(admin.locator('main')).not.toContainText('尚未接入真实模型')
  await expect(admin.locator('main')).not.toContainText(/左侧胸膜|右肺上叶|逐项勾对记录/)
  await fit(admin)
  await checkpoint(admin, 'D03 计数核对')
  console.log('四端 POST 资源与状态', writes.join(', '))
  expect(unexpected).toEqual([])
  expect(errors.flat()).toEqual([])
})

test('SGLang · 已领取的原件更正后，迟到返回不能恢复 V1 待办', async ({ page: doc, context }) => {
  const profile = { name: '虚构孟女士', number: 'F-VERSION', phone: '13900000342' }
  const observer = await context.newPage()
  const errors = [doc, observer].map(track)
  await login(observer, 'doc')
  await login(doc, 'doc')
  await openRecord(doc, profile)
  await verifyLedger(doc, '右肺上叶结节', checklist ? '2027-12-31' : '2026-12-31')
  const first = doc.waitForResponse(
    (response) => response.url().endsWith('/documents') && response.request().method() === 'POST',
  )
  await sign(
    doc,
    'REVISE',
    checklist
      ? '建议2027年8月复查胸部 CT，对照右肺上叶结节。'
      : '建议2026年9月复查胸部 CT，观察右肺上叶结节。另建议2026年10月复查胸部 CT，检查左肺下叶结节。',
  )
  const { data } = await (await first).json()
  await nav(observer, 'AI 智能核查')
  await expect(observer.locator('tbody tr').filter({ hasText: '运行中' }).first()).toBeVisible()
  console.log('V1运行中', Date.now())
  await doc.bringToFront()
  await doc.goto('/doctor/reports/' + data.id)
  await click(doc, '更正报告')
  await modal(doc).locator('textarea').nth(1).fill('核准签发版，更新安排及目标')
  await confirm(
    doc,
    checklist ? '建议2027年11月复查胸部 CT，对照右肺上叶结节。' : '右肺上叶结节建议2026年11月复查胸部 CT。',
  )
  console.log('V2已更正', Date.now())
  await nav(doc, '待办事项')
  const main = doc.locator('main')
  const issue = main.locator('a').filter({ hasText: '疑似漏登' })
  await expect(issue.first()).toContainText('11月', { timeout: 125000 })
  await expect(issue).toHaveCount(1)
  await issue.first().click()
  await expect(main).toContainText('版本 V2')
  await expect(doc.locator('mark')).toContainText('11月')
  await expect(main).not.toContainText('左肺下叶结节')
  await checkpoint(doc, 'C05 仅 V2 十一月进入待办')
  await click(doc, '驳回')
  await confirm(doc, '已逐项核对并记录本次人工处置')
  await nav(doc, '待办事项')
  await expect(main).not.toContainText('疑似漏登')
  await observer.bringToFront()
  await observer.reload()
  await expect(observer.locator('main')).toContainText('旧结果未采用')
  expect(errors.flat()).toEqual([])
})
