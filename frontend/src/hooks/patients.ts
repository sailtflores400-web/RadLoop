import { mockEnabled } from '@/app/config'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useCan, useSession } from '@/stores/session'
import { patientService } from '@/services'
import { useData } from './data'

// The selected patient may come from a deep link or a previous search page.
// Preserve the selection by its server ID even when the results change.
export function usePatientOptions(id: string, active = true) {
  const [search, setSearch] = useState('')
  const token = useSession((s) => s.token)
  const accessRevision = useSession((s) => s.accessRevision)
  const enabled = useCan('patient.read') && active
  const keyword = search.trim()
  const query = useInfiniteQuery({
    queryKey: [token, accessRevision, 'patient-options', keyword],
    refetchInterval: mockEnabled ? false : 10000,
    gcTime: mockEnabled ? undefined : 0,
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      patientService.list({ keyword: keyword || undefined, page: pageParam, pageSize: 20 }),
    getNextPageParam: (page) =>
      page.items.length && page.page * page.pageSize < page.total ? page.page + 1 : undefined,
    enabled,
  })
  const rows = new Map(
    query.data?.pages.flatMap((p) => p.items.map((item) => [item.id, item] as const)) ?? [],
  )
  const detail = useData(
    'patient',
    () => patientService.getById(id),
    id,
    enabled && !!id && (!mockEnabled || !rows.has(id)),
  )
  const current = rows.get(id) ?? detail.data
  if (!keyword && current) rows.set(current.id, current)
  return {
    current,
    props: {
      showSearch: true,
      filterOption: false,
      loading: query.isFetching && !query.isFetchingNextPage,
      onSearch: setSearch,
      onVisibleChange: (open: boolean) => {
        if (!open) setSearch('')
      },
      notFoundContent: query.isError ? '读取失败，请重新检索' : '没有匹配的患者',
      onPopupScroll: (list: HTMLElement) => {
        if (
          query.hasNextPage &&
          !query.isFetching &&
          list.scrollHeight - list.clientHeight - list.scrollTop < 72
        )
          void query.fetchNextPage()
      },
      options: [...rows.values()].map((p) => ({ value: p.id, label: p.name + ' · ' + p.number })),
    },
  }
}
