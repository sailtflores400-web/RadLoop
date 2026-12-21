import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { click, confirm, date, modal, select, track } from '../e2e/actions'
import { bind, login, openRecord, patientAccess, sign } from './actions'

// Hold only an already authorized response. Subsequent requests still reach the server.
async function delayedDetail(page: Page, link: string, instructions: string) {
  const pattern = '**/api/v1/rounds/' + link.split('/').at(-1)
  let resume!: () => void
  const hold = new Promise<void>((resolve) => {
    resume = resolve
  })
  let finished!: () => void
  const delivered = new Promise<void>((resolve) => {
    finished = resolve
  })
  let captured!: (ok: boolean) => void
  const capturedBody = new Promise<boolean>((resolve) => {
    captured = resolve
  })
  await page.route(
    pattern,
    async (route) => {
      const original = await route.fetch()
      captured(original.ok() && (await original.text()).includes(instructions))
      await hold
      await route.fulfill({ response: original })
      finished()
    },
    { times: 1 },
  )
  await page.goto(link)
  expect(await capturedBody).toBe(true)
  // Detect even a brief stale paint followed by a later polling correction.
  await page.evaluate((text) => {
    document.body.dataset.leaked = 'no'
    new MutationObserver(() => {
      if (document.body.innerText.includes(text)) document.body.dataset.leaked = 'yes'
    }).observe(document.body, { subtree: true, childList: true, characterData: true })
  }, instructions)
  return async () => {
    resume()
    await delivered
    await page.bringToFront()
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
  }
}

test('撤回及解绑后，同一患者的旧页面和延迟响应不能恢复失效正文', async ({ page: doc, context }) => {
  test.skip(process.env.RADLOOP_TEST_MODE !== 'manual')
  await revokeAccess(doc, context, { name: '虚构宗女士', number: 'F-RELEASE', phone: '13900000851' })
})

test('医生独立登录时，患者一页获知撤权，另一页迟到的正文也不能回显', async ({ page, browser, baseURL }) => {
  test.skip(process.env.RADLOOP_TEST_MODE !== 'manual')
  // A separate doctor's browser cannot broadcast the withdrawal to either patient tab.
  const patients = await browser.newContext({ baseURL })
  try {
    await revokeAccess(page, patients, { name: '虚构游女士', number: 'F-REMOTE', phone: '13900000852' })
  } finally {
    await patients.close()
  }
})

async function revokeAccess(
  doc: Page,
  context: BrowserContext,
  profile: { name: string; number: string; phone: string },
) {
  const [p, slow] = await Promise.all([context.newPage(), context.newPage()])
  const errors = [p, slow, doc].map(track)
  const v1 = '甲版要求，请携带预约单。'
  const v2 = '乙版要求，请携带旧片。'
  await login(doc, 'doc')
  await openRecord(doc, profile)
  const archive = doc.url()
  await bind(p, doc, profile)
  await sign(doc, 'R1', '右肺上叶结节建议于2026年9月复查胸部 CT。')
  await click(doc, '新建随访计划')
  await select(doc, doc.locator('.arco-select').nth(1), 'R1')
  await select(doc, doc.locator('.arco-select').nth(2), '右肺上叶结节')
  await doc.getByPlaceholder('请输入复查项目').fill('胸部 CT')
  await date(doc.getByPlaceholder('请选择复查月份'), '2026-09')
  await doc.getByPlaceholder('请填写正式复查要求').fill(v1)
  await click(doc, '仅确认计划')
  await click(doc, '登记任务')
  await confirm(doc)
  await click(doc, '发布安排')
  await confirm(doc)
  await p.reload()
  await click(p, '查看复查详情')
  await click(p, '确认收到安排')
  await confirm(p)
  const link = p.url()
  await expect(p.locator('main')).toContainText(v1)
  // Receiving a receipt advances the round. A separate doctor gets no local refresh event.
  if (context !== doc.context()) await doc.reload()
  await patientAccess(slow, profile, false)
  await expect(slow.locator('main h1')).toContainText(profile.name)
  const detailPath = '/api/v1/rounds/' + link.split('/').at(-1)
  const refusals: string[] = []
  p.on('response', (r) => {
    if (new URL(r.url()).pathname === detailPath && r.status() === 403) refusals.push(r.url())
  })
  const resumeFirst = await delayedDetail(slow, link, v1)
  try {
    await click(doc, '撤回公开安排')
    await confirm(doc, '调整公开要求')
    await p.bringToFront()
    await expect(p.locator('main')).toContainText('没有访问权限', { timeout: 15000 })
    await expect(p.locator('main')).not.toContainText(v1)
  } finally {
    await resumeFirst()
  }
  await expect(slow.locator('main')).toContainText('没有访问权限', { timeout: 15000 })
  await expect(slow.locator('body')).toHaveAttribute('data-leaked', 'no')
  expect(refusals).toHaveLength(1)
  const attempts: string[] = []
  p.on('request', (req) => {
    if (new URL(req.url()).pathname === detailPath) attempts.push(req.method())
  })
  await p.bringToFront()
  // The first denial still reaches the audit log. Only an explicit retry
  // should create another request while this old page stays mounted.
  const refused = p.waitForResponse((r) => new URL(r.url()).pathname === detailPath && r.status() === 403)
  await click(p, '重新加载')
  await refused
  await expect(p.locator('main')).toContainText('没有访问权限')
  expect(refusals).toHaveLength(2)
  const beforeChanges = attempts.length
  await click(doc, '变更计划')
  await modal(doc).locator('textarea').first().fill(v2)
  await modal(doc).getByPlaceholder('请输入医疗依据或会诊意见').fill('院内复查资料核对')
  await confirm(doc)
  await expect(doc.locator('main')).toContainText(v2)
  await click(doc, '重新发布安排')
  await confirm(doc)
  await p.bringToFront()
  await expect(p.locator('main')).toContainText('没有访问权限')
  expect(attempts).toHaveLength(beforeChanges)
  await click(p, '重新加载')
  await expect(p.locator('main')).toContainText(v2)
  await expect(p.locator('main')).not.toContainText(v1)
  await p.goto(link)
  await expect(p.locator('main')).toContainText(v2)
  await expect(p.locator('main')).not.toContainText(/甲版要求|院内复查资料核对/)
  await click(p, '确认收到安排')
  await confirm(p)
  await doc.goto(archive)
  const resumeSecond = await delayedDetail(slow, link, v2)
  try {
    await click(doc, '撤销凭据或解绑')
    await confirm(doc, '主管核实后撤销关联')
    await p.bringToFront()
    await expect(p).toHaveURL(/login/, { timeout: 15000 })
  } finally {
    await resumeSecond()
  }
  await expect(slow).toHaveURL(/login/, { timeout: 15000 })
  await expect(slow.locator('body')).toHaveAttribute('data-leaked', 'no')
  await expect(doc.locator('main')).toContainText(profile.name)
  for (const page of [p, slow]) {
    await page.goto(link)
    await expect(page).toHaveURL(/login/)
    await expect(page.locator('body')).not.toContainText(/甲版要求|乙版要求|虚构宗女士/)
    await expect(page.locator('body')).not.toContainText(profile.name)
  }
  expect(errors.flat()).toEqual([])
}
