import { strict as assert } from 'node:assert'
import { requireRow, type DB } from '../../src/mocks/repositories/schema'
import { encodeSnapshot } from '../../src/mocks/repositories/identity'

const unique = (values: string[], label: string) => assert.equal(values.length, new Set(values).size, label)

// Cross-entity checks at each committed state. These also describe the uniqueness and
// foreign-key constraints that the PostgreSQL implementation needs to preserve.
export function verifyRelations(db: DB) {
  const saved = encodeSnapshot(db)
  unique(
    saved.accounts.map((u) => u.account),
    'duplicate login',
  )
  unique(
    saved.employees.map((e) => e.userId),
    'duplicate employee profile',
  )
  for (const d of db.departments) {
    for (const id of [...d.managerIds, ...d.dutyIds]) {
      const u = requireRow(db.users, id)
      assert.ok(u.enabled && u.departmentId === d.id)
      assert.ok(u.roles.includes('NURSE') || (!d.dutyIds.includes(id) && u.roles.includes('DOCTOR')))
    }
  }
  unique(
    db.bindings.map((b) => b.userId),
    'duplicate binding',
  )
  for (const x of db.bindings) {
    assert.ok(requireRow(db.users, x.userId).roles.includes('PATIENT'))
    requireRow(db.patients, x.patientId)
  }
  for (const p of db.patients) {
    const doctors = db.responsibilities.filter(
      (x) => x.patientId === p.id && x.role === 'DOCTOR' && !x.validTo,
    )
    assert.equal(doctors.length, 1, p.id)
    assert.equal(doctors[0].userId, p.doctorId)
  }
  for (const c of db.cases) {
    const v = requireRow(db.caseVersions, c.currentVersionId)
    assert.equal(v.caseId, c.id)
    assert.equal(v.patientId, c.patientId)
    const current = db.publications.filter((x) => x.caseId === c.id && x.status === 'PUBLISHED')
    assert.equal(current.length, c.status === 'PUBLISHED' ? 1 : 0, c.id)
    if (current.length) assert.equal(current[0].caseVersionId, v.id)
  }
  for (const v of db.caseVersions) {
    assert.equal(v.reportIds.length, v.reportVersionIds.length)
    v.reportVersionIds.forEach((id, i) => {
      const report = requireRow(db.reportVersions, id)
      assert.equal(report.reportId, v.reportIds[i])
      assert.equal(report.patientId, v.patientId)
    })
  }
  unique(
    db.receipts.map((x) => x.publicationId),
    'duplicate receipt',
  )
  for (const pub of db.publications) {
    const receipt = db.receipts.find((x) => x.publicationId === pub.id)
    assert.equal(receipt?.caseVersionId, pub.caseVersionId)
    assert.equal(receipt?.patientId, requireRow(db.cases, pub.caseId).patientId)
  }
  for (const r of db.rounds) {
    assert.equal(requireRow(db.targets, r.targetId).patientId, r.patientId)
    const plans = db.plans.filter((x) => x.roundId === r.id && x.status === 'ACTIVE')
    assert.equal(plans.length, 1, r.id)
    const tasks = db.tasks.filter((t) => t.roundId === r.id && t.status !== 'CANCELLED')
    assert.ok(tasks.length <= 1, r.id)
    assert.ok(db.appointments.filter((a) => a.roundId === r.id && a.status === 'BOOKED').length <= 1)
    const t = tasks[0]
    if (!t) continue
    assert.equal(t.planId, plans[0].id)
    assert.equal(t.patientId, r.patientId)
    assert.equal(t.status === 'COMPLETED', r.status === 'COMPLETED')
    if (t.appointmentId) assert.equal(requireRow(db.appointments, t.appointmentId).roundId, r.id)
    const active = db.responsibilities.filter((a) => a.taskId === t.id && !a.validTo)
    assert.equal(active.length, t.ownerId && t.status !== 'COMPLETED' ? 1 : 0, t.id)
    if (active.length) assert.equal(active[0].userId, t.ownerId)
    for (const h of db.handovers.filter((h) => h.taskId === t.id && h.status === 'PENDING'))
      assert.equal(h.fromId, t.ownerId)
    if (r.status === 'COMPLETED') {
      const review = db.reviews.find((x) => x.roundId === r.id && x.decision === 'CONFIRM_COMPLETE')
      assert.ok(review?.evidenceIds.length)
      assert.equal(r.resultUnderReview, false)
      for (const versionId of review.evidenceIds)
        assert.ok(db.reports.some((d) => d.currentVersionId === versionId && d.status === 'VERIFIED'))
    }
  }
  for (const d of db.reports) {
    const v = requireRow(db.reportVersions, d.currentVersionId)
    assert.equal(v.reportId, d.id)
    assert.equal(v.patientId, d.patientId)
    if (d.roundId) assert.equal(requireRow(db.rounds, d.roundId).patientId, d.patientId)
  }
  for (const x of db.reportLinks) {
    assert.equal(requireRow(db.rounds, x.roundId).targetId, x.targetId)
    if (x.status === 'ACTIVE')
      assert.equal(requireRow(db.reports, x.reportId).currentVersionId, x.reportVersionId)
  }
  for (const e of db.evidence) {
    const v = requireRow(db.reportVersions, e.documentVersionId)
    assert.equal(v.content.slice(e.start, e.end), e.quote)
    assert.equal(v.reportId, e.documentId)
    assert.equal(v.patientId, e.patientId)
    assert.equal(v.version, e.documentVersion)
    if (e.roundId) assert.equal(requireRow(db.rounds, e.roundId).targetId, e.targetId)
  }
  unique(
    db.findings.filter((f) => f.status === 'PENDING_REVIEW').map((f) => f.signature),
    'duplicate active finding',
  )
}
