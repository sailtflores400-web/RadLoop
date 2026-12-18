import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { preview } from 'vite'
import { chromium } from '@playwright/test'

// Exercise the built application without MSW or an API server. Keep non-local
// requests inside the test even if a developer has an external API configured.
const server = await preview({
  mode: 'production',
  preview: { host: '127.0.0.1', port: 0, strictPort: true },
})
try {
  const address = server.httpServer.address()
  assert(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  const browser = await chromium.launch({
    env: {
      ...process.env,
      LD_LIBRARY_PATH: [resolve('.local/usr/lib/x86_64-linux-gnu'), process.env.LD_LIBRARY_PATH]
        .filter(Boolean)
        .join(':'),
    },
  })
  try {
    const page = await browser.newPage({ locale: 'zh-CN' })
    page.setDefaultTimeout(8000)
    const errors: string[] = [],
      requests: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (request) => requests.push(request.url()))
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort('connectionrefused'),
    )
    await page.goto(origin + '/')
    await page.getByText('欢迎登录', { exact: true }).waitFor()
    assert.equal(await page.getByText('演示体验', { exact: true }).count(), 0)
    assert.equal(existsSync('dist/mockServiceWorker.js'), false)
    assert.doesNotMatch(await page.locator('main').innerText(), /Powered by SGLang/)
    assert.equal(await page.getByText(/仅限虚构资料/).count(), 1)
    await page.getByPlaceholder('请输入员工账号').fill('sample')
    await page.getByPlaceholder('请输入密码').fill('Example111')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    const message = await page.locator('.arco-alert').innerText()
    assert.equal(
      await page.evaluate(() => navigator.serviceWorker.getRegistrations().then((r) => r.length)),
      0,
    )
    assert.equal(
      requests.some((url) => url.includes('mockServiceWorker') || url.includes('/mocks/')),
      false,
    )
    assert(requests.some((url) => url.endsWith('/api/v1/auth/login')))
    assert.match(page.url(), /\/login$/)
    assert.deepEqual(errors, [])
    assert.match(message, /服务不可用/)
    console.log('Production smoke OK · HTTP login, no mock worker or demo, API unavailable')
  } finally {
    await browser.close()
  }
} finally {
  await new Promise<void>((resolve, reject) =>
    server.httpServer.close((err) => (err ? reject(err) : resolve())),
  )
}
