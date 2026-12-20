import type { RoundDetail, RoundView } from '@/contracts/clinical'
import { periodText, startOf } from '@/utils/period'

export const roundPath = (id: string) => '/patient/followups/' + id

export function receiptLabel(r: RoundView) {
  if (r.task?.needsSupplement && r.materialReceipt && r.materialReceipt !== 'NONE')
    return '材料已收到，需补充'
  if (r.materialReceipt === 'PENDING_CHECK') return '材料已收到，待核对'
  if (r.materialReceipt === 'VERIFIED') return '材料已核对'
}

export function receiptNotice(r: RoundDetail) {
  if (!receiptLabel(r) || r.task?.needsSupplement) return
  if (r.materialReceipt === 'VERIFIED')
    return {
      title: '本轮材料已核对',
      content: '无需重复提交同一份材料。请等待医护人员办理，医生审核后才能完成本轮。',
    }
  const submitted = r.requests.some((q) => q.status === 'SUBMITTED')
  return {
    title: submitted
      ? '补充材料已提交'
      : r.reports.some((d) => d.status === 'PENDING_CHECK' && d.source === 'PATIENT')
        ? '材料已提交'
        : '本轮材料已收到',
    content: '请等待护士核对，无需重复提交同一份材料。如需补充，会在这里说明。',
  }
}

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
  const received = receiptLabel(r)
  if (received) return received
  if (r.examinedAt) return '已登记检查'
  return '随访中'
}
