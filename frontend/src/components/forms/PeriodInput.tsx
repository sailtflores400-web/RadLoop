import { DatePicker, Select } from '@arco-design/web-react'
import type { Period } from '@/contracts/base'
import { useState } from 'react'
export function PeriodInput({
  value,
  onChange,
}: {
  value?: Period | null
  onChange?: (p: Period | null) => void
}) {
  const [mode, setMode] = useState<Period['precision']>(value?.precision ?? 'MONTH')
  const precision = value?.precision ?? mode
  return (
    <div className="row period-input">
      <Select
        aria-label="时间精度"
        style={{ width: 110, flexShrink: 0 }}
        value={precision}
        options={[
          { label: '计划月份', value: 'MONTH' },
          { label: '日期范围', value: 'RANGE' },
          { label: '指定日期', value: 'DAY' },
        ]}
        onChange={(v) => {
          setMode(v)
          onChange?.(null)
        }}
      />
      {precision === 'RANGE' ? (
        <DatePicker.RangePicker
          className="grow"
          value={value?.precision === 'RANGE' ? [value.start, value.end] : []}
          onChange={(v) =>
            onChange?.(v?.length === 2 ? { precision: 'RANGE', start: v[0], end: v[1] } : null)
          }
        />
      ) : precision === 'DAY' ? (
        <DatePicker
          className="grow"
          value={value?.precision === 'DAY' ? value.date : undefined}
          onChange={(v) => onChange?.(v ? { precision: 'DAY', date: v } : null)}
        />
      ) : (
        <DatePicker.MonthPicker
          format="YYYY-MM"
          className="grow"
          placeholder="请选择复查月份"
          value={value?.precision === 'MONTH' ? value.month : undefined}
          onChange={(month) => onChange?.(month ? { precision: 'MONTH', month } : null)}
        />
      )}
    </div>
  )
}
