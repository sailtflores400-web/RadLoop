import { mockEnabled } from '@/app/config'
import { useQuery, QueryClient, QueryCache, type QueryKey } from '@tanstack/react-query'
import { Message } from '@arco-design/web-react'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useSession } from '@/stores/session'
import { type ApiError, normalizeError } from '@/api/errors'
import type { Page, Query } from '@/contracts/base'

export const changes =
  typeof window !== 'undefined' && 'BroadcastChannel' in window
    ? new BroadcastChannel('radloop-events')
    : null

// A refresh carries only an opaque event ID. If several tabs lose access in
// the same transfer they can identify the repeated check, without sharing
// account, resource, or session information.
const checking = new WeakMap<QueryKey, { event: string; refusal: Promise<ApiError | undefined> }>()
let dispatching: string | undefined

export const client = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      if (mockEnabled) return
      const denial = normalizeError(error)
      if (denial.status !== 403) return
      const key = query.meta?.denialKey
      if (Array.isArray(key) && client.getQueryData(key) === error) {
        client.removeQueries({ queryKey: key, exact: true })
        return
      }
      if (query.state.data !== undefined) {
        useSession.getState().forgetAccess()
        // Only the refusal survives the access reset. Remounting this same
        // detail must not repeat the denied request or its security audit.
        if (Array.isArray(key)) client.setQueryData(key, denial)
      }
      // A withdrawal from a different browser has no local mutation event.
      // Let other tabs discard pending reads and check their own authorization.
      changes?.postMessage(checking.get(query.queryKey)?.event ?? crypto.randomUUID())
    },
  }),
  defaultOptions: {
    queries: { retry: false, staleTime: 10000, refetchOnWindowFocus: true },
    mutations: { retry: false },
  },
})
useSession.subscribe((state, previous) => {
  if (state.token !== previous.token || state.accessRevision !== previous.accessRevision) client.clear()
  if (!mockEnabled && previous.token && !state.token && state.expired)
    changes?.postMessage(crypto.randomUUID())
})
async function revalidate(event?: string) {
  // Invalidation alone reuses an unfinished first fetch with no cached data.
  // A pre-withdrawal response must not populate a newly opened detail page.
  if (!mockEnabled) {
    await client.cancelQueries({
      fetchStatus: 'fetching',
      predicate: (query) => query.state.data === undefined,
    })
  }
  // invalidateQueries starts active reads synchronously. Independent polling,
  // focus changes, and subsequent commands each require a fresh authorization.
  dispatching = event
  try {
    return client.invalidateQueries()
  } finally {
    dispatching = undefined
  }
}
if (changes) changes.onmessage = (e) => void revalidate(typeof e.data === 'string' ? e.data : undefined)
export function refresh() {
  const event = crypto.randomUUID()
  changes?.postMessage(event)
  return revalidate(event)
}
async function checkDetail<T>(record: QueryKey, load: () => Promise<T>, signal: AbortSignal) {
  const event = dispatching
  const pending = checking.get(record)
  if (!event) {
    checking.delete(record)
    return load()
  }
  if (pending?.event === event) {
    // Only a refusal is reusable. Never return data from a cancelled check.
    const denied = await pending.refusal
    signal.throwIfAborted()
    if (denied) throw denied
  }
  const request = load()
  const refusal = request.then(
    () => undefined,
    (error) => {
      const denied = normalizeError(error)
      return denied.status === 403 ? denied : undefined
    },
  )
  checking.set(record, { event, refusal })
  return request
}
export function useData<T>(
  view: string | [resource: string, view: string],
  load: () => Promise<T>,
  args: unknown = null,
  enabled = true,
  poll?: number | ((data: T | undefined) => number | false),
) {
  const token = useSession((s) => s.token)
  const accessRevision = useSession((s) => s.accessRevision)
  const entry = useLocation().key
  // Two views can depend on the same permission to read one record. Only
  // share the refusal across the reset, never the data or different parameters.
  const key = typeof view === 'string' ? view : view[0]
  const denialKey =
    !mockEnabled && (typeof args === 'string' || Array.isArray(args))
      ? ['denied', entry, key, args]
      : undefined
  // Recheck every visible clinical projection. File bytes follow the parent record's
  // authorization and are released when its list changes or the preview unmounts.
  const live =
    !mockEnabled && !['attachment', 'demo', 'settings', 'policies', 'department-options'].includes(key)
  return useQuery({
    queryKey: [token, accessRevision, view, args],
    meta: { denialKey },
    queryFn: (context) => {
      const denied = denialKey && client.getQueryData(denialKey)
      if (denied) throw denied
      if (denialKey && client.getQueryState(context.queryKey)?.data !== undefined)
        return checkDetail(context.queryKey, load, context.signal)
      return load()
    },
    // Keep the denial visible and allow explicit refetch. Polling, focus and
    // broadcasts must not keep retrying a resource this session can no longer read.
    enabled: (query) =>
      enabled && (mockEnabled || !query.state.error || normalizeError(query.state.error).status !== 403),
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
