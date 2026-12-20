import { checklist, checkpoint } from './checklist'
import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { click, modal, confirm, select, date, nav, track } from '../e2e/actions'
import { openRecord, login, bind, sign, fit, material, checkReport } from './actions'

test('T2/T3 独立报告 → 真实 Worker → 医生登记发布 → 护士及患者同一轮次', async ({ page: doc, context }) => {
  test.skip(!['fixture', 'contract', 'sglang'].includes(process.env.RADLOOP_TEST_MODE ?? ''))
  const real = process.env.RADLOOP_TEST_MODE === 'sglang'
  const supervisor = real ? 'docb' : 'doc'
  const timeout = real ? 85000 : 20000
  const [p, n, a] = await Promise.all([context.newPage(), context.newPage(), context.newPage()])
  const errors = [p, n, a, doc].map(track)
  await doc.bringToFront()
  await login(doc, supervisor)
  await openRecord(doc)
  const archive = doc.url()
  await bind(p, doc)
  await click(doc, '核实执行台账')
  const m = modal(doc)
  await select(doc, m.locator('.arco-select').first(), '右肺上叶结节')
  await m.getByPlaceholder('请输入核验来源').fill('虚构台账人工核实')
  await date(m.locator('.arco-picker input').first(), '2026-01-01')
  await date(m.locator('.arco-picker input').last(), '2026-12-31')
  await select(doc, m.locator('.arco-select').last(), '来源正常')
  await confirm(doc)
  await click(doc, '录入独立预约')
  await select(doc, m.locator('.arco-select').first(), '右肺上叶结节')
  await m.getByPlaceholder('请输入外部预约号').fill('B1')
  await m.getByPlaceholder('请输入检查项目').fill('胸部 CT')
  await m.getByPlaceholder('请输入检查医院').fill('虚构检查中心')
  await date(m.locator('.arco-picker input'), '2026-09-10')
  await m.getByPlaceholder('请输入时段').fill('10:00')
  await confirm(doc)
  const docs = checklist
    ? [
        { text: '建议2026年10月复查胸部 CT，随访右肺上叶结节。' },
        { text: '正式替代原复查时间，右肺上叶结节改于2026年9月复查胸部 CT，其他意见不变。' },
      ]
    : real
      ? [
          { text: '薄层扫描显示右肺上叶结节。建议 2026 年 10 月复查胸部 CT，跟踪右肺上叶结节。' },
          { text: '正式替代原建议，右肺上叶结节改于 2026 年 9 月复查胸部 CT，其余项目不变。' },
        ]
      : JSON.parse(readFileSync('../inference/examples/inputs/formal.json', 'utf-8')).documents
  await sign(doc, 'R1', docs[0].text)
  if (real) {
    let originalIssue = ''
    if (checklist) {
      await nav(doc, '待办事项')
      const october = doc.locator('main a').filter({ hasText: '疑似漏登' })
      await expect(october).toHaveCount(1, { timeout })
      await expect(october).toContainText('10月')
      originalIssue = (await october.getAttribute('href'))!
      await october.click()
      await expect(doc.locator('main')).not.toContainText('虚构检查中心')
      await expect(doc.locator('mark')).toHaveText(docs[0].text)
      await checkpoint(doc, 'B05 R1 十月，九月预约未抵消待办')
      await doc.goto(archive)
    }
    await sign(
      doc,
      'D1',
      checklist
        ? '仅讨论右肺上叶结节是否提前至2026年8月复查胸部 CT，尚未形成决定，原安排不变。'
        : '仅讨论右肺上叶结节是否提前至 2026 年 8 月复查胸部 CT。未形成决定，原安排不变。',
      'discussion',
    )
    const checks: string[] = []
    const watch = async (r: import('@playwright/test').Response) => {
      if (!new URL(r.url()).pathname.endsWith('/todos')) return
      const json = await r.json().catch(() => null)
      const count = json?.data?.items?.filter((i: { kind: string }) => i.kind === '核查').length
      checks.push(`${r.status()}/${count ?? '?'}`)
    }
    doc.on('response', watch)
    await nav(doc, '待办事项')
    await expect(doc).toHaveURL(/\/doctor\/todos$/)
    const existing = doc.locator('main a').filter({ hasText: '疑似漏登' }).first()
    if (checklist) {
      // Same month, new evidence. Await the refreshed issue before opening it.
      await expect(existing).toBeVisible({ timeout })
      await expect(existing).not.toHaveAttribute('href', originalIssue, { timeout })
    }
    try {
      await expect(existing).toContainText(checklist ? '10月' : '10 月', { timeout })
    } finally {
      doc.off('response', watch)
      console.log('讨论后待办 HTTP/核查数', checks, await doc.evaluate(() => document.visibilityState))
    }
    await existing.click()
    await expect(doc.locator('main')).toContainText('版本 V1')
    await expect(doc.locator('main')).not.toContainText('虚构检查中心')
    if (checklist) {
      await expect(doc.locator('mark').filter({ hasText: '8月' })).toHaveCount(1)
      await expect(doc.locator('main')).toContainText('讨论中')
    }
    await checkpoint(doc, 'B05 讨论未生效，仍按十月核实')
    await doc.goto(archive)
  }
  await sign(doc, 'M1', docs[1].text, true)
  await a.bringToFront()
  await login(a, 'manager')
  await nav(a, '系统监控')
  await expect(a.locator('main')).toContainText('最近心跳')
  await expect(a.locator('main')).toContainText('健康')
  await nav(a, 'AI 推理中心')
  await expect(a.locator('main')).toContainText('旧配置待处理')
  await fit(a)
  await doc.bringToFront()
  await nav(doc, '待办事项')
  await expect(doc.locator('main')).toContainText('疑似漏登', { timeout })
  if (real)
    await expect(doc.locator('main a').filter({ hasText: '疑似漏登' }).first()).toContainText(
      checklist ? '9月' : '9 月',
      {
        timeout,
      },
    )
  await doc.locator('main a').filter({ hasText: '疑似漏登' }).first().click()
  await expect(doc.locator('mark').filter({ hasText: checklist ? '10月' : '10 月' })).toHaveCount(1)
  await expect(doc.locator('mark').filter({ hasText: checklist ? '9月' : '9 月' })).toHaveCount(1)
  if (real) {
    await expect(doc.locator('mark').filter({ hasText: checklist ? '8月' : '8 月' })).toHaveCount(1)
    await expect(doc.locator('main')).toContainText('讨论中')
  }
  await expect(doc.locator('main')).toContainText('独立签发报告')
  await expect(doc.locator('main')).toContainText('虚构台账人工核实')
  await expect(doc.locator('main')).toContainText('虚构检查中心')
  await expect(doc.locator('main')).toContainText('精确到月')
  await checkpoint(doc, 'B05 M1 正式替代，核实九月预约')
  await click(doc, '制定随访计划')
  await doc.getByPlaceholder('请填写正式复查要求').fill('请按九月预约携带原片。')
  await doc.getByPlaceholder('可填写与原建议不同的原因或核实经过').fill('核对会诊原句、沿用已有预约')
  await click(doc, '登记并发布给患者')
  await expect(doc.locator('main')).toContainText('已公开')
  await expect(doc.locator('main')).toContainText('2026-09-10')
  const rid = doc.url().split('/').at(-1)!
  await expect(doc.locator('main')).toContainText('本轮暂无关联材料。计划已有报告依据')
  await click(doc, '分派护士')
  await select(doc, m.locator('.arco-select'), '虚构甲护士')
  await confirm(doc)
  await n.bringToFront()
  await login(n, 'nurse')
  await nav(n, '随访任务')
  await click(n, '签收任务')
  await confirm(n)
  await click(n, '虚构林女士')
  await expect(n).toHaveURL(new RegExp(rid + '$'))
  await expect(n.locator('main')).toContainText('2026-09-10')
  await expect(n.locator('main')).not.toContainText('计划已有报告依据')
  await p.bringToFront()
  await p.reload()
  await click(p, '查看复查详情')
  await expect(p).toHaveURL(new RegExp(rid + '$'))
  await expect(p.locator('main')).toContainText('2026-09-10')
  await expect(p.locator('main')).not.toContainText('疑似漏登')
  await fit(p)
  await click(p, '确认收到安排')
  await confirm(p)
  await doc.bringToFront()
  await nav(doc, '工作台首页')
  const activeMetric = doc.locator('button.metric').filter({ hasText: '有效执行任务' })
  await expect(activeMetric.locator('strong')).toContainText('1')
  await activeMetric.click()
  await expect(doc).toHaveURL(/kind=LIVE/)
  await expect(doc.locator('tbody tr').filter({ hasText: '虚构林女士' })).toHaveCount(1)
  await fit(doc)
  await nav(doc, '待办事项')
  await expect(doc.locator('main')).not.toContainText('疑似漏登')
  const texts = checklist
    ? [
        { date: '2026-09-12', text: '复查胸部 CT。左肺下叶结节与前片比较稳定。右肺上叶结节本次未评价。' },
        {
          date: '2026-09-13',
          text: '更正右肺上叶结节本次未评价一句，与4月影像对照右肺上叶结节大小稳定。左肺下叶结节意见维持。建议2027年3月复查胸部 CT，对照右肺上叶结节。',
        },
      ]
    : real
      ? [
          { date: '2026-09-12', text: '左肺下叶结节与前片对照稳定。右肺上叶结节本次未评价。' },
          {
            date: '2026-09-13',
            text: '更正右肺上叶结节本次未评价一句，与 4 月影像对照右肺上叶结节大小稳定。左肺下叶结节意见维持。建议 2027 年 3 月复查胸部 CT，对照右肺上叶结节。',
          },
        ]
      : JSON.parse(readFileSync('../inference/examples/inputs/addendum.json', 'utf-8')).documents
  await p.bringToFront()
  await material(p, texts[0].text, texts[0].date, true)
  await n.bringToFront()
  await checkReport(n, '复查报告')
  await doc.bringToFront()
  await doc.reload()
  await expect(doc.locator('main')).toContainText('完成依据不足', { timeout })
  await doc.locator('main a').filter({ hasText: '完成依据不足' }).first().click()
  await expect(doc.locator('mark').filter({ hasText: '右肺上叶结节本次未评价' })).toHaveCount(1)
  if (checklist) {
    const issue = doc.url()
    await checkpoint(doc, 'B06 左侧已评价，右侧依据不足')
    await doc.goto('/doctor/followups/' + rid)
    await doc.locator('.arco-checkbox').filter({ hasText: 'R-' }).click()
    await click(doc, '人工核实目标')
    await select(doc, m.locator('.arco-select').first(), '正式替代原复查时间')
    await select(doc, m.locator('.arco-select').last(), '本次未评价')
    await m.locator('textarea').first().fill('核对已上传的原文和目标定位')
    const refusal = doc.waitForResponse(
      (r) => r.url().endsWith('/target-reviews') && r.request().method() === 'POST',
    )
    await m.locator('.arco-btn-primary').last().click()
    expect((await refusal).status()).toBe(409)
    expect((await (await refusal).json()).message).toContain('不能支持本轮目标评价')
    await expect(doc.getByText(/原句不能支持本轮目标评价/).first()).toBeVisible()
    await checkpoint(doc, 'B06 不能用否定原句确认目标')
    await click(m, '取消')
    await doc.goto(issue)
  }
  await click(doc, '要求补证')
  await confirm(doc, '请补充原始目标的评价')
  await p.bringToFront()
  if (checklist) {
    await p.reload()
    await expect(p.locator('main')).toContainText('请补充原始目标的评价')
    await checkpoint(p, 'B06 患者接收补证要求')
  }
  await material(p, texts[1].text, texts[1].date, true)
  await n.bringToFront()
  await checkReport(n, '补充报告')
  await expect(n.locator('main')).toContainText('2026-09-12')
  await expect(n.locator('main')).toContainText('2026-09-13 11:30')
  await doc.bringToFront()
  await doc.goto('/doctor/followups/' + rid)
  await expect(doc.locator('main')).toContainText('下一轮建议 · 独立审核', { timeout })
  await expect(doc.getByRole('button', { name: '录入下一轮建议' })).toHaveCount(0)
  await click(doc, '查看已有下一轮建议')
  await expect(doc.locator('#next-review')).toBeInViewport()
  await expect(doc.locator('#next-review')).toBeFocused()
  const parallel = await context.newPage()
  errors.push(track(parallel))
  await login(parallel, supervisor)
  await nav(parallel, '待办事项')
  await parallel.locator('main a').filter({ hasText: '下一轮' }).first().click()
  let supplement = ''
  if (real) {
    await expect(
      parallel.locator('mark').filter({ hasText: '右肺上叶结节本次未评价' }).first(),
    ).toBeVisible()
    await expect(
      parallel.locator('mark').filter({ hasText: checklist ? '2027年3月' : '2027 年 3 月' }),
    ).toBeVisible()
    const original = parallel
      .locator('.evidence-doc')
      .filter({ hasText: checklist ? '与4月影像对照' : '与 4 月影像对照' })
    supplement = (await original.getByText('查看报告').getAttribute('href'))!
  }
  await checkpoint(parallel, 'B07 补充件与父版原句、下一轮证据')
  await click(doc, '审核下一轮')
  await click(parallel, '更正建议')
  await confirm(parallel, '交叉核对候选来源后保留三月')
  await expect(modal(doc)).toContainText('建议已更新，请关闭后重新核实', { timeout: 15000 })
  await expect(modal(doc).locator('.arco-btn-primary')).toBeDisabled()
  await click(modal(doc), '取消')
  await expect(modal(doc)).toBeHidden()
  await parallel.close()
  await doc.bringToFront()
  await click(doc, '审核下一轮')
  await confirm(doc, '独立确认三月下一轮建议')
  await expect(doc.locator('main')).not.toContainText('本轮随访已完成')
  await doc.locator('.arco-checkbox').filter({ hasText: 'S-' }).click()
  if (checklist) {
    await expect(doc.getByRole('button', { name: '确认本轮完成' })).toBeDisabled()
    await expect(doc.locator('main')).toContainText('请先人工核实目标和评价原句')
    await expect(doc.locator('main')).not.toContainText('查看新一轮随访')
    await p.reload()
    await expect(p.locator('main')).not.toContainText(/三月下一轮|2027年3月/)
    await checkpoint(doc, 'B07–B08 已审核下一轮，缺少确认依据不能完成')
  }
  await click(doc, '人工核实目标')
  if (checklist) {
    await select(doc, m.locator('.arco-select').last(), '与4月影像对照')
    await m.locator('textarea').first().fill('核对本次材料')
    await expect(m.locator('.arco-btn-primary')).toBeDisabled()
    await checkpoint(doc, 'B08 待补齐四月原件及定位')
  }
  await select(
    doc,
    modal(doc).locator('.arco-select').first(),
    checklist ? '正式替代原复查时间' : '正式替代原建议',
  )
  if (!checklist) await select(doc, modal(doc).locator('.arco-select').last(), '与 4 月影像对照')
  await confirm(doc, '对照已按一月原件、四月会诊和病灶标识复核')
  await expect(doc.locator('main')).toContainText('医生已人工核实')
  await click(doc, '确认本轮完成')
  await confirm(doc, '已复核右肺上叶结节')
  await click(doc, '登记外部协调回执')
  await select(doc, m.locator('.arco-select'), '已收到院方取消回执')
  await m.getByPlaceholder('请输入凭据来源').fill('虚构检查中心书面回函')
  await m.getByPlaceholder('请输入核实说明').fill('院外另日检查已完成，原预约已由外院取消')
  await confirm(doc)
  await expect(doc.locator('main')).toContainText('外院已回函确认取消')
  await expect(doc.getByRole('button', { name: '登记外部协调回执' })).toHaveCount(0)
  await checkpoint(doc, 'B08 本轮完成并处理回函，下一轮尚未登记')
  await click(doc, '登记已审核下一轮')
  await confirm(doc, '三月独立登记，待护士分派')
  await expect(doc.locator('main')).toContainText('查看新一轮随访')
  await expect(doc.getByRole('button', { name: '录入下一轮建议' })).toHaveCount(0)
  await expect(doc.getByRole('link', { name: '已有第 2 轮，查看计划' })).toHaveAttribute(
    'href',
    (await doc.getByRole('link', { name: '查看新一轮随访' }).getAttribute('href'))!,
  )
  await p.reload()
  await expect(p.locator('main')).toContainText('已复核右肺上叶结节')
  await expect(p.locator('main')).not.toContainText('三月独立登记')
  await expect(p.locator('main')).not.toContainText('虚构检查中心书面回函')
  await click(doc, '查看新一轮随访')
  await expect(doc.locator('main')).toContainText('第 2 轮')
  const rounds = doc.locator('.round-summary')
  await expect(rounds).toHaveCount(2)
  await expect(rounds.first()).toContainText('第 1 轮')
  await expect(rounds.first()).toContainText('结案')
  await expect(rounds.last()).toContainText('第 2 轮 · 当前查看')
  await expect(doc.locator('main')).toContainText('未公开')
  await fit(doc)
  if (real) {
    await checkpoint(doc, 'B08 第二轮未公开')
    await doc.goto(supplement)
    await click(doc, '更正报告')
    await modal(doc).locator('textarea').nth(1).fill('同一原件的比较结论已撤销，需重审')
    await confirm(
      doc,
      checklist
        ? '撤回右肺上叶结节稳定的比较结论，右肺上叶结节本次无法评价。左肺下叶结节意见维持。'
        : '右肺上叶结节此前稳定的比较结论撤回，本次无法评价。左肺下叶结节意见维持。',
    )
    await p.bringToFront()
    await expect(p.locator('main')).toContainText('原结果已暂停使用', { timeout: 15000 })
    await expect(p.locator('main')).not.toContainText('已复核右肺上叶结节')
    if (checklist) {
      const old = p.url()
      await p.goto(old)
      await expect(p.locator('main')).toContainText('原结果已暂停使用')
      await expect(p.locator('main')).not.toContainText('已复核右肺上叶结节')
      await checkpoint(p, 'B09 旧链接暂停显示结果')
    }
    await doc.bringToFront()
    await nav(doc, '待办事项')
    await doc.locator('main a').filter({ hasText: '已结案依据发生更正' }).first().click()
    await expect(doc.locator('.evidence-doc')).toHaveCount(2)
    await click(doc, '复核更正及公开结论')
    await modal(doc).locator('textarea').nth(1).fill('已核实本次报告未评价原目标，请联系主管医生。')
    await confirm(doc, '核实更正件与父版的对应关系，保留原决定记录')
    await p.reload()
    await expect(p.locator('main')).toContainText('已核实本次报告未评价原目标')
    await expect(p.locator('main')).not.toContainText('保留原决定记录')
    await expect(p.locator('main')).not.toContainText('已复核右肺上叶结节')
    await checkpoint(p, 'B09 仅公开新批准结果')
    await expect(p.locator('main')).not.toContainText('三月独立登记')
  }
  expect(errors.flat()).toEqual([])
})
