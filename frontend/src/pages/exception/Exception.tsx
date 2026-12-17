import { Component, type ReactNode } from 'react'
import { Button, Result, Skeleton } from '@arco-design/web-react'
import { useNavigate } from 'react-router-dom'
import { normalizeError } from '@/api/errors'
export function Loading() {
  return (
    <div style={{ padding: 22, background: 'white', borderRadius: 6 }} role="status" aria-label="正在加载">
      <Skeleton animation text={{ rows: 5, width: ['75%', '90%', '65%', '80%', '45%'] }} />
    </div>
  )
}
export function Exception({
  code = 500,
  message,
  retry,
}: {
  code?: number
  message?: string
  retry?: () => void
}) {
  const navigate = useNavigate()
  const title =
    code === 403
      ? '没有访问权限'
      : code === 404
        ? '页面或记录不存在'
        : code === 401
          ? '登录已过期'
          : '服务不可用'
  return (
    <Result
      style={{ background: '#fff', borderRadius: 6, padding: '70px 12px' }}
      status={code === 403 ? '403' : code === 404 ? '404' : '500'}
      title={title}
      subTitle={
        message ??
        (code === 403
          ? '请确认当前身份与授权范围。'
          : code === 404
            ? '请检查访问地址。'
            : '暂时无法连接服务，请稍后重试。')
      }
      extra={
        <>
          {retry && (
            <Button type="primary" onClick={retry}>
              重新加载
            </Button>
          )}{' '}
          <Button onClick={() => navigate('/', { replace: true })}>返回首页</Button>
        </>
      }
    />
  )
}
export function Async<T>({
  query,
  children,
}: {
  query: { data: T | undefined; isLoading: boolean; error: unknown; refetch: () => unknown }
  children: (data: T) => ReactNode
}) {
  if (query.error) {
    const e = normalizeError(query.error)
    return <Exception code={e.status} message={e.message} retry={() => void query.refetch()} />
  }
  if (query.data === undefined || query.isLoading) return <Loading />
  return <>{children(query.data)}</>
}
export class Boundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false }
  static getDerivedStateFromError() {
    return { error: true }
  }
  render() {
    return this.state.error ? <Exception retry={() => window.location.reload()} /> : this.props.children
  }
}
