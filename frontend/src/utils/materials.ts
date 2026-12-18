import type { ReportView } from '@/contracts/clinical'

/** Only the active versions in this target's material set can be resubmitted. */
export function currentMaterials(reports: ReportView[]) {
  const active = reports.filter((d) => d.status !== 'STALE' && ['RECHECK', 'SUPPLEMENT'].includes(d.kind))
  const replaced = new Set(active.map((d) => d.supplementsVersionId))
  return active.filter((d) => !replaced.has(d.current.id))
}
