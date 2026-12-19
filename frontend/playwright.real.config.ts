import { defineConfig } from '@playwright/test'
import { resolve } from 'node:path'
process.env.LD_LIBRARY_PATH = [resolve('.local/usr/lib/x86_64-linux-gnu'), process.env.LD_LIBRARY_PATH]
  .filter(Boolean)
  .join(':')
const baseURL = process.env.RADLOOP_TEST_BASE
const chrome = process.env.RADLOOP_TEST_CHROME
if (!baseURL?.match(/^http:\/\/127\.0\.0\.1:\d+$/) || !process.env.RADLOOP_TEST_PASS)
  throw new Error('Run python -m scripts.demo --browser')
export default defineConfig({
  testDir: 'tests/real',
  workers: 1,
  // Visible WSLg runs include native window switching and document rendering.
  // Preserve the individual action and assertion deadlines.
  timeout: chrome || process.env.RADLOOP_TEST_MODE === 'sglang' ? 480000 : 150000,
  expect: { timeout: 8000 },
  reporter: 'list',
  // Failed assertions can include a page snapshot with a short-lived demo code.
  preserveOutput: 'never',
  outputDir: 'test-results/real',
  use: {
    baseURL,
    headless: !chrome,
    launchOptions: chrome ? { executablePath: chrome, args: ['--disable-gpu'] } : {},
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    viewport: { width: 1280, height: 720 },
    timezoneId: 'Asia/Shanghai',
    locale: 'zh-CN',
    actionTimeout: 8000,
  },
})
