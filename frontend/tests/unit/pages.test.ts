import { it, expect } from 'vitest'
import { collectOptions } from '../../src/services/pages'

it('选择项跨页读取到实际总条数，并保持后端顺序', async () => {
  const ids = Array.from({ length: 413 }, (_, i) => ({ id: 'choice-' + i }))
  const calls: number[] = []
  const { items } = await collectOptions(async ({ page, pageSize }) => {
    calls.push(page)
    return { page, pageSize, total: ids.length, items: ids.slice((page - 1) * pageSize, page * pageSize) }
  })
  expect(calls).toEqual([1, 2, 3])
  expect(items).toEqual(ids)
  expect(await collectOptions(async (p) => ({ ...p, items: [], total: 0 }))).toEqual({ items: [] })
})

it('翻页中重复、提前结束或总数改变时停止，防止遗漏或无限请求', async () => {
  for (const next of [
    { total: 3, items: [{ id: 'a' }] },
    { total: 3, items: [] },
    { total: 2, items: [{ id: 'b' }] },
  ]) {
    const read = collectOptions(async (p) => ({
      page: p.page,
      pageSize: 1,
      ...(p.page === 1 ? { total: 3, items: [{ id: 'a' }] } : next),
    }))
    await expect(read).rejects.toMatchObject({ status: 409, code: 'PAGE_CHANGED' })
  }
})
