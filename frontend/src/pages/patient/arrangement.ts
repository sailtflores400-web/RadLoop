import type { RoundView } from '@/contracts/clinical'
import { periodText, startOf } from '@/utils/period'

export const roundPath = (id: string) => '/patient/followups/' + id

export function dateText(r: RoundView) {
  return (
    r.task?.appointment?.date ??
    r.appointments.find((a) => a.status === 'BOOKED')?.date ??
    periodText(r.plan.period)
  )
}

function priority(r: RoundView) {
  if (r.task?.needsSupplement) return 0
  if (r.resultUnderReview) return 1
  if (r.examinedAt || r.task?.status === 'PENDING_REVIEW') return 3
  return 2
}

export function currentRound(rounds: RoundView[]) {
  return (
    rounds
      .filter((r) => r.status === 'OPEN')
      .sort(
        (a, b) =>
          priority(a) - priority(b) ||
          (a.task?.appointment?.date ?? startOf(a.plan.period)).localeCompare(
            b.task?.appointment?.date ?? startOf(b.plan.period),
          ),
      )[0] ??
    rounds.find((r) => r.resultUnderReview) ??
    rounds[0]
  )
}

export function progressLabel(r: RoundView) {
  if (r.resultUnderReview) return '结果待重新审核'
  if (r.status === 'COMPLETED') return '已完成'
  if (r.task?.needsSupplement) return '待补材料'
  if (r.task?.status === 'PENDING_REVIEW') return '医生审核中'
  if (r.examinedAt) return '已登记检查'
  return '随访中'
}
