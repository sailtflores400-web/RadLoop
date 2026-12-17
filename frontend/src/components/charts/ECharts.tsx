import { useEffect, useRef } from 'react'
import * as echarts from 'echarts/core'
import { SVGRenderer } from 'echarts/renderers'
import { LineChart, BarChart, PieChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import type { Series } from '@/contracts/operations'
import { label } from '@/utils/labels'
import { Blank } from '@/components/common/Views'
echarts.use([SVGRenderer, LineChart, BarChart, PieChart, GridComponent, TooltipComponent])
const colors = ['#0F766E', '#5B8FF9', '#F7AA4B', '#7C70DA', '#48C2AD', '#D95769', '#92A3BA']
export type Props = {
  data: Series[]
  type?: 'line' | 'bar' | 'ring'
  height?: number
  unit?: string
  color?: string
}
export default function Chart({ data, type = 'line', height = 218, unit = '', color = colors[0] }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const total = data.reduce((s, x) => s + x.value, 0)
  useEffect(() => {
    if (!el.current) return
    const chart = echarts.init(el.current, undefined, { renderer: 'svg' })
    const axis = {
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: { color: '#778494', fontSize: 12 },
      splitLine: { lineStyle: { color: '#e9edf2', type: 'dashed' } },
    }
    const font = getComputedStyle(document.body).fontFamily
    chart.setOption({
      animationDuration: 450,
      animationEasing: 'cubicOut',
      textStyle: { fontFamily: font },
      color: colors,
      tooltip: {
        trigger: type === 'ring' ? 'item' : 'axis',
        confine: true,
        renderMode: 'richText',
        valueFormatter: (n: number) => n + unit,
      },
      ...(type === 'ring'
        ? {
            series: [
              {
                type: 'pie',
                radius: ['63%', '85%'],
                padAngle: 2,
                label: { show: false },
                itemStyle: { borderRadius: 3 },
                data: data.map((x) => ({ name: label(x.label), value: x.value })),
              },
            ],
          }
        : {
            grid: { top: 20, bottom: 30, left: 40, right: 18 },
            xAxis: {
              ...axis,
              type: 'category',
              data: data.map((d) => label(d.label)),
              boundaryGap: type === 'bar',
              axisLine: { show: true, lineStyle: { color: '#e5e6eb' } },
              splitLine: { show: false },
            },
            yAxis: { ...axis, type: 'value', minInterval: 1, splitNumber: 4 },
            series: [
              {
                type,
                data: data.map((x) => x.value),
                barMaxWidth: 30,
                smooth: 0.32,
                symbolSize: 7,
                itemStyle: { color, borderRadius: [4, 4, 0, 0] },
                lineStyle: { width: 2.5 },
                areaStyle:
                  type === 'line'
                    ? {
                        color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                          { offset: 0, color: color + '42' },
                          { offset: 1, color: color + '03' },
                        ]),
                      }
                    : undefined,
              },
            ],
          }),
    })
    const observer = new ResizeObserver(() => {
      if (!chart.isDisposed()) chart.resize()
    })
    observer.observe(el.current)
    return () => {
      observer.disconnect()
      chart.dispose()
    }
  }, [data, type, color, unit])
  if (type === 'ring' && !total) return <Blank text="暂无分布数据" />
  const graph = (
    <div
      ref={el}
      role="img"
      aria-label={data.map((d) => label(d.label) + ' ' + d.value).join('，')}
      style={{ height, width: '100%' }}
    />
  )
  return type === 'ring' ? (
    <div className="ring-chart">
      <div className="ring-plot">
        {graph}
        <div>
          <strong>{total}</strong>
          <small>合计</small>
        </div>
      </div>
      <div className="ring-labels">
        {data.map((d, i) => (
          <div key={d.label}>
            <i style={{ background: colors[i % colors.length] }} />
            <span>{label(d.label)}</span>
            <b>{d.value}</b>
          </div>
        ))}
      </div>
    </div>
  ) : (
    graph
  )
}
