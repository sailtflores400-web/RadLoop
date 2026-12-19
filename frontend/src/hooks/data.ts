import { mockEnabled } from '@/app/config'
import { useQuery, QueryClient, QueryCache } from '@tanstack/react-query'
import { Message } from '@arco-design/web-react'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useSession } from '@/stores/session'
import { normalizeError } from '@/api/errors'
import type { Page, Query } from '@/contracts/base'

export const client = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      if (!mockEnabled && normalizeError(error).status === 403 && query.state.data !== undefined) {
        useSession.getState().forgetAccess()
      }
    },
  }),
  defaultOptions: {
    queries: { retry: false, staleTime: 10000, refetchOnWindowFocus: true },
    mutations: { retry: false },
  },
})
useSession.subscribe((state, previous) => {
  if (state.token !== previous.token || state.accessRevision !== previous.accessRevision) client.clear()
})
export const changes =
  typeof window !== 'undefined' && 'BroadcastChannel' in window
    ? new BroadcastChannel('radloop-events')
    : null
async function revalidate() {
  // Invalidation alone reuses an unfinished first fetch with no cached data.
  // A pre-withdrawal response must not populate a newly opened detail page.
  if (!mockEnabled) {
    await client.cancelQueries({
      fetchStatus: 'fetching',
      predicate: (query) => query.state.data === undefined,
    })
  }
  return client.invalidateQueries()
}
if (changes) changes.onmessage = () => void revalidate()
export function refresh() {
  changes?.postMessage('refresh')
  return revalidate()
}
export function useData<T>(
  key: string,
  load: () => Promise<T>,
  args: unknown = null,
  enabled = true,
  poll?: number | ((data: T | undefined) => number | false),
) {
  const token = useSession((s) => s.token)
  const accessRevision = useSession((s) => s.accessRevision)
  // Recheck every visible clinical projection. File bytes follow the parent record's
  // authorization and are released when its list changes or the preview unmounts.
  const live =
    !mockEnabled && !['attachment', 'demo', 'settings', 'policies', 'department-options'].includes(key)
  return useQuery({
    queryKey: [token, accessRevision, key, args],
    queryFn: load,
    enabled,
    gcTime: mockEnabled ? undefined : 0,
    // A just-submitted report often finishes during the first few visits
    // to the worklist. Limit faster polling to this visible query's first 30 s.
    refetchInterval:
      typeof poll === 'function'
        ? (query) => poll(query.state.data)
        : (poll ??
          (live
            ? (query) => (key === 'todos' && query.state.dataUpdateCount <= 12 ? 2500 : 10000)
            : false)),
  })
}
// Pin the first choice only once. An update must not move a draft to another task.
export function useFirstOption(first?: string, initial = '') {
  const [selected, setSelected] = useState(initial)
  useEffect(() => {
    if (!selected && first) setSelected(first)
  }, [selected, first])
  return [selected, setSelected] as const
}
export function useList<T>(
  key: string,
  list: (q: Query) => Promise<Page<T>>,
  initial: Query = {},
  fromRoute: boolean | 'history' = false,
  poll?: (data: Page<T> | undefined) => number | false,
) {
  const [search] = useSearchParams()
  // Scope the last submitted filters to this history entry. Never put search
  // text in the page URL or persistent storage. Session/access changes clear client.
  const entry = useLocation().key
  const [params, set] = useState<Query>(() => ({
    page: 1,
    pageSize: 10,
    ...initial,
    ...(fromRoute === true
      ? Object.fromEntries(
          ['kind', 'status', 'keyword'].filter((k) => search.has(k)).map((k) => [k, search.get(k)]),
        )
      : {}),
    ...(fromRoute === 'history' ? client.getQueryData<Query>(['filters', key, entry]) : {}),
  }))
  useEffect(() => {
    if (fromRoute === 'history') client.setQueryData(['filters', key, entry], params)
  }, [entry, fromRoute, key, params])
  const result = useData(key, () => list(params), params, true, poll)
  function filter(q: Query) {
    set((p) => ({ ...p, ...q, page: 1 }))
  }
  function reset() {
    const fields = { page: 1, pageSize: params.pageSize, ...initial }
    set(fields)
    return fields
  }
  const pagination = {
    current: params.page,
    pageSize: params.pageSize,
    total: result.data?.total ?? 0,
    showTotal: true,
    sizeCanChange: true,
    sizeOptions: [5, 10, 20, 50],
    onChange: (page: number, pageSize: number) =>
      set((p) => ({ ...p, page: pageSize === p.pageSize ? page : 1, pageSize })),
  }
  return { result, params, filter, reset, pagination, items: result.data?.items ?? [] }
}
export function useAction() {
  const lock = useRef(false)
  // Keep the command locked through the refresh. Do not cache command closures or credentials.
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run<T>(job: () => Promise<T>, success = '操作成功', done?: (value: T) => void) {
    if (lock.current) return false
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const data = await job()
      if (success) Message.success(success)
      done?.(data)
      await refresh()
      return true
    } catch (e) {
      const err = normalizeError(e)
      if (err.code === 'SESSION_CHANGED') return false
      if (err.status === 403) await revalidate()
      setError(err.message)
      Message.error({ content: err.message, duration: 4500 })
      if (err.status === 409) await refresh()
      return false
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return { run, busy, error, clear: () => setError('') }
}
export function useCountdown() {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    if (seconds <= 0) return
    const t = window.setTimeout(() => setSeconds(seconds - 1), 1000)
    return () => clearTimeout(t)
  }, [seconds])
  return [seconds, setSeconds] as const
}
