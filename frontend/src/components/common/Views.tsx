import { useState, type ReactNode } from 'react'
import { Button, Card, DatePicker, Empty, Input, Select, Table, Tag, Tooltip } from '@arco-design/web-react'
import type { ColumnProps } from '@arco-design/web-react/es/Table'
import { IconArrowLeft, IconRefresh, IconSearch, IconRight } from '@arco-design/web-react/icon'
import { Link, useNavigate } from 'react-router-dom'
import { useMe } from '@/stores/session'
import { routeGranted } from '@/router/navigation'
import { useList } from '@/hooks/data'
import type { Query } from '@/contracts/base'
import { label, tone, type Option } from '@/utils/labels'
import { Async } from '@/pages/exception/Exception'
export function Status({ value, children }: { value?: string | null; children?: ReactNode }) {
  return value ? <Tag color={tone(value)}>{children ?? label(value)}</Tag> : <span className="soft">—</span>
}
export function PageTitle({
  title,
  sub,
  back,
  children,
}: {
  title: ReactNode
  sub?: ReactNode
  back?: string | (() => void)
  children?: ReactNode
}) {
  const navigate = useNavigate()
  return (
    <div className="between page-title">
      <div className="wrap">
        {back && (
          <Button
            type="text"
            aria-label="返回列表"
            icon={<IconArrowLeft />}
            onClick={typeof back === 'function' ? back : () => navigate(back)}
          />
        )}
        <h1>{title}</h1>
        {sub && <span className="section-note">{sub}</span>}
      </div>
      {children && <div className="actions">{children}</div>}
    </div>
  )
}
export function More({ to, children = '查看全部' }: { to: string; children?: ReactNode }) {
  const me = useMe()
  if (!routeGranted(me, to)) return null
  return (
    <Link to={to} className="more">
      {children}
      <IconRight />
    </Link>
  )
}
export function Info({ items, columns = 1 }: { items: [ReactNode, ReactNode][]; columns?: number }) {
  return (
    <dl className={'info info-' + columns}>
      {items.map(([k, v], i) => (
        <div key={i}>
          <dt>{k}</dt>
          <dd>{v || '—'}</dd>
        </div>
      ))}
    </dl>
  )
}
export function Blank({ text = '暂无相关记录' }: { text?: string }) {
  return <Empty description={text} />
}
export function col<T>(title: string, render: (row: T) => ReactNode, width?: number): ColumnProps<T> {
  return { title, width, render: (_, row) => render(row) }
}
export function Ellipsis({ text, width = 240 }: { text: string; width?: number }) {
  return (
    <Tooltip content={text}>
      <div className="clip" style={{ maxWidth: width }}>
        {text}
      </div>
    </Tooltip>
  )
}
export type ListState<T> = ReturnType<typeof useList<T>>
type FilterProps = {
  placeholder?: string
  statuses?: Option[]
  kinds?: Option[]
  kindLabel?: string
  departments?: Option[]
  date?: boolean
  search?: boolean
}
export function Filters<T>({
  state,
  placeholder = '输入关键词',
  statuses,
  kinds,
  kindLabel = '全部类型',
  departments,
  date,
  search = true,
}: FilterProps & { state: ListState<T> }) {
  const { params, filter, reset } = state
  const [values, setValues] = useState<Query>(params)
  const update = (patch: Query) => setValues((v) => ({ ...v, ...patch }))
  function submit() {
    const { keyword } = values
    filter({
      ...(search ? { keyword: keyword || undefined } : {}),
      ...(statuses ? { status: values.status || undefined } : {}),
      ...(kinds ? { kind: values.kind || undefined } : {}),
      ...(departments ? { departmentId: values.departmentId || undefined } : {}),
      ...(date ? { from: values.from, to: values.to } : {}),
    })
  }
  return (
    <div className="query-bar">
      {search && (
        <Input
          allowClear
          prefix={<IconSearch />}
          placeholder={placeholder}
          value={values.keyword ?? ''}
          onChange={(keyword) => update({ keyword })}
          onPressEnter={submit}
        />
      )}
      {kinds && (
        <Select
          allowClear
          options={kinds}
          placeholder={kindLabel}
          value={values.kind}
          onChange={(kind) => update({ kind })}
        />
      )}
      {departments && (
        <Select
          allowClear
          options={departments}
          placeholder="全部科室"
          value={values.departmentId}
          onChange={(departmentId) => update({ departmentId })}
        />
      )}
      {statuses && (
        <Select
          allowClear
          options={statuses}
          placeholder="全部状态"
          value={values.status}
          onChange={(status) => update({ status })}
        />
      )}
      {date && (
        <DatePicker.RangePicker
          allowClear
          value={values.from && values.to ? [values.from, values.to] : []}
          onChange={(v) => update({ from: v?.[0], to: v?.[1] })}
        />
      )}
      <div className="actions">
        <Button type="primary" icon={<IconSearch />} onClick={submit}>
          查询
        </Button>
        <Button
          icon={<IconRefresh />}
          onClick={() => {
            setValues(reset())
          }}
        >
          重置
        </Button>
      </div>
    </div>
  )
}
export function DataTable<T extends { id: string }>({
  state,
  columns,
  width = 900,
  filters,
  emptyText,
  extra,
  title,
  children,
}: {
  state: ListState<T>
  columns: ColumnProps<T>[]
  width?: number
  filters?: FilterProps
  emptyText?: string
  extra?: ReactNode
  title?: ReactNode
  children?: ReactNode
}) {
  return (
    <Card title={title} extra={extra} className="table-panel">
      {children}
      {filters && <Filters state={state} {...filters} />}
      <Async query={state.result}>
        {(data) => (
          <Table<T>
            rowKey="id"
            columns={columns}
            data={data.items}
            scroll={{ x: width }}
            loading={state.result.isFetching}
            noDataElement={<Blank text={emptyText} />}
            pagination={state.pagination}
          />
        )}
      </Async>
    </Card>
  )
}
