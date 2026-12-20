import { useEffect, useState } from 'react'
import type { RoundView } from '@/contracts/clinical'
import { dateText, receiptLabel } from './arrangement'

export function useRoundChoice(rows: RoundView[] | undefined, requested?: string) {
  const choices = (rows ?? []).flatMap((r) =>
    r.task
      ? [
          {
            value: r.task.id,
            roundId: r.id,
            status: r.task.status,
            needsSupplement: r.task.needsSupplement,
            receipt: receiptLabel(r),
            patient: r.patient.name,
            identifier: r.target.identifier,
            title: r.target.label + ' · 第 ' + r.sequence + ' 轮',
            detail: r.plan.exam + ' · ' + dateText(r),
          },
        ]
      : [],
  )
  // Generated target codes matter only when the visible choices would otherwise coincide.
  const counts = new Map<string, number>()
  for (const c of choices) counts.set(c.title, (counts.get(c.title) ?? 0) + 1)
  const options = choices.map((c) => ({
    ...c,
    label: [c.title, c.detail, (counts.get(c.title) ?? 0) > 1 && c.identifier].filter(Boolean).join(' · '),
  }))
  // Bind to a task, even when navigating by round. Never move a draft on refresh,
  // revocation or a change that leaves only one eligible task.
  const [taskId, choose] = useState<string>()
  const initial = requested
    ? options.find((c) => c.roundId === requested)
    : options.length === 1
      ? options[0]
      : undefined
  const first = rows && (initial?.value ?? '')
  useEffect(() => {
    if (taskId === undefined && first !== undefined) choose(first)
  }, [taskId, first])
  const selected = options.find((c) => c.value === taskId)
  const unavailable = !selected && !!(taskId || requested)
  return { options, taskId, selected, choose, unavailable }
}
