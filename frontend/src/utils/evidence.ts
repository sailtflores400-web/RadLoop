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
