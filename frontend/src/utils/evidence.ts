import type { FindingDetail, ReportDetail } from '@/contracts/audit'

export function currentPlanSource(d: ReportDetail) {
  const parent = d.parentSource
  return (
    d.status === 'VERIFIED' &&
    (d.kind === 'ORIGINAL' ||
      (d.kind === 'CONSULT' &&
        (!d.supplementsVersionId ||
          (parent?.id === d.supplementsVersionId &&
            parent.version === parent.currentVersion &&
            parent.status === 'VERIFIED'))))
  )
}

export function findingSources(f: FindingDetail) {
  return f.reports.filter(
    (d) =>
      d.patientId === f.patientId &&
      d.status === 'VERIFIED' &&
      (d.kind === 'ORIGINAL' || d.kind === 'CONSULT') &&
      f.versionIds.includes(d.current.id) &&
      (!f.targetId || !d.current.targetIds.length || d.current.targetIds.includes(f.targetId)),
  )
}

// Only preselect a suggestion if there is one effective source. A discussion
// does not replace an original, and a confirmed change concerns its own parent.
export function initialFindingSource(f: FindingDetail, sources: FindingDetail['reports']) {
  if (sources.length === 1) return sources[0].current.id
  if (!f.planSuggestion) return
  const replaced = new Set(
    sources
      .filter((d) => f.changes.some((c) => c.confirmed && c.sourceVersionId === d.current.id))
      .map((d) => d.supplementsVersionId),
  )
  const effective = sources.filter(
    (d) => d.current.conclusion !== 'DISCUSSION' && !replaced.has(d.current.id),
  )
  if (effective.length === 1 && effective[0].current.id === f.planSuggestion.sourceVersionId)
    return effective[0].current.id
}

export function codepointSlice(text: string, start: number, end?: number) {
  const points = Array.from(text)
  if (
    !Number.isInteger(start) ||
    start < 0 ||
    (end !== undefined && (!Number.isInteger(end) || end < start || end > points.length))
  )
    return ''
  return points.slice(start, end).join('')
}

// Split at every verified boundary. Overlapping quotes each retain their own scroll target.
export function evidenceSegments(
  content: string,
  refs: { id: string; start: number; end: number; quote: string }[],
) {
  const points = Array.from(content)
  const starts = new Map<number, string[]>()
  const deltas = new Map<number, number>([
    [0, 0],
    [points.length, 0],
  ])
  for (const { id, start, end, quote } of refs) {
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end <= start ||
      end > points.length ||
      points.slice(start, end).join('') !== quote
    )
      continue
    starts.set(start, [...(starts.get(start) ?? []), id])
    deltas.set(start, (deltas.get(start) ?? 0) + 1)
    deltas.set(end, (deltas.get(end) ?? 0) - 1)
  }
  const stops = [...deltas.keys()].sort((a, b) => a - b)
  let active = 0
  return stops.slice(0, -1).map((offset, i) => {
    active += deltas.get(offset) ?? 0
    return {
      offset,
      marked: active > 0,
      starts: starts.get(offset) ?? [],
      text: points.slice(offset, stops[i + 1]).join(''),
    }
  })
}
