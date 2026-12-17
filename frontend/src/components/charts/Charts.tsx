import { lazy, Suspense } from 'react'
import { Skeleton } from '@arco-design/web-react'
import type { Props } from './ECharts'

const ECharts = lazy(() => import('./ECharts'))
export function Chart(props: Props) {
  return (
    <Suspense
      fallback={
        <div style={{ height: props.height ?? 218 }}>
          <Skeleton animation text={{ rows: 4 }} />
        </div>
      }
    >
      <ECharts {...props} />
    </Suspense>
  )
}
