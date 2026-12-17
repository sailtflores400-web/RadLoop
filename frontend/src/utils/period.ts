import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
dayjs.extend(utc)
// All hospital calendar dates use UTC+08. Month-only values remain month-only in storage.
const hospitalTime = (value?: string) => dayjs(value).utcOffset(8 * 60)
export const calendarDay = (value: string) =>
  value.length === 10 ? value : hospitalTime(value).format('YYYY-MM-DD')
import type { Period } from '@/contracts/base'
export function startOf(p: Period) {
  return p.precision === 'MONTH' ? p.month + '-01' : p.precision === 'RANGE' ? p.start : p.date
}
export function endOf(p: Period) {
  return p.precision === 'MONTH'
    ? dayjs(p.month + '-01')
        .endOf('month')
        .format('YYYY-MM-DD')
    : p.precision === 'RANGE'
      ? p.end
      : p.date
}
export function within(p: Period, date: string) {
  return startOf(p) <= date && endOf(p) >= date
}
export function periodText(p: Period | null | undefined) {
  return !p
    ? '未指定'
    : p.precision === 'MONTH'
      ? dayjs(p.month + '-01').format('YYYY 年 M 月')
      : p.precision === 'RANGE'
        ? p.start + ' 至 ' + p.end
        : p.date
}
export function fmt(value?: string | null, format = 'YYYY-MM-DD HH:mm') {
  return value ? (value.includes('T') ? hospitalTime(value) : dayjs(value)).format(format) : '—'
}
export const today = () => hospitalTime().format('YYYY-MM-DD')
