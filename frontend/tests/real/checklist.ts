import type { Page } from '@playwright/test'

// Opt in only for a separate run on the independent checklist's fixed texts.
// Keep the normal regression and fixture scenarios on their original samples.
export const checklist = process.env.RADLOOP_TEST_MODE === 'sglang' && process.env.PHASE3_CHECKLIST === '1'

export async function checkpoint(page: Page, label: string) {
  if (!checklist) return
  console.log('核验节点', label, Date.now())
  if (process.env.RADLOOP_TEST_CHROME) {
    await page.bringToFront()
    // Dwell for the observer only after the assertions, never used for synchronization.
    await page.waitForTimeout(1800)
  }
}
