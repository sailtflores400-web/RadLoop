import { useQuery, useMutation, QueryClient } from '@tanstack/react-query'
import { Message } from '@arco-design/web-react'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useSession } from '@/stores/session'
import { normalizeError } from '@/api/errors'
import type { Page, Query } from '@/contracts/base'

export const client = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 10000, refetchOnWindowFocus: true },
    mutations: { retry: false },
  },
})
export const changes =
  typeof window !== 'undefined' && 'BroadcastChannel' in window
    ? new BroadcastChannel('radloop-events')
    : null
if (changes) changes.onmessage = () => void client.invalidateQueries()
export function refresh() {
  changes?.postMessage('refresh')
  return client.invalidateQueries()
}
export function useData<T>(
  key: string,
  load: () => Promise<T>,
  args: unknown = null,
  enabled = true,
  poll?: number,
) {
  const token = useSession((s) => s.token)
  return useQuery({ queryKey: [token, key, args], queryFn: load, enabled, refetchInterval: poll ?? false })
}
export function useList<T>(
  key: string,
  list: (q: Query) => Promise<Page<T>>,
  initial: Query = {},
  fromRoute = false,
) {
  const [search] = useSearchParams()
  const [params, set] = useState<Query>(() => ({
    page: 1,
    pageSize: 10,
    ...initial,
    ...(fromRoute
      ? Object.fromEntries(
          ['kind', 'status', 'keyword'].filter((k) => search.has(k)).map((k) => [k, search.get(k)]),
        )
      : {}),
  }))
  const result = useData(key, () => list(params), params)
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
  const mutation = useMutation({ mutationFn: (job: () => Promise<unknown>) => job() })
  const [error, setError] = useState('')
  async function run<T>(job: () => Promise<T>, success = '操作成功', done?: (value: T) => void) {
    if (lock.current) return false
    lock.current = true
    setError('')
    try {
      const data = (await mutation.mutateAsync(job)) as T
      if (success) Message.success(success)
      done?.(data)
      await refresh()
      return true
    } catch (e) {
      const err = normalizeError(e)
      setError(err.message)
      Message.error({ content: err.message, duration: 4500 })
      if (err.status === 409) await refresh()
      return false
    } finally {
      lock.current = false
    }
  }
  return { run, busy: mutation.isPending, error, clear: () => setError('') }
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
