import { ApiError } from '@/api/errors'
import type { Page } from '@/contracts/base'

// Used for a bounded catalogue, one patient's records or a filtered work queue.
// Patient lookups use incremental server-side search instead.
export async function collectOptions<T extends { id: string }>(
  load: (paging: { page: number; pageSize: number }) => Promise<Page<T>>,
): Promise<{ items: T[] }> {
  const rows = new Map<string, T>()
  let requested: number | undefined
  for (let page = 1; ; page++) {
    const batch = await load({ page, pageSize: 200 })
    requested ??= batch.total
    const before = rows.size
    for (const item of batch.items) rows.set(item.id, item)
    if (
      batch.page !== page ||
      batch.total !== requested ||
      rows.size !== before + batch.items.length ||
      rows.size > requested ||
      (!batch.items.length && rows.size < requested)
    )
      throw new ApiError(409, 'PAGE_CHANGED', '读取多页记录期间列表发生变化，请刷新后重试')
    if (rows.size === requested) return { items: [...rows.values()] }
  }
}
