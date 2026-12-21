import {
  allow,
  checkVersion,
  ensure,
  find,
  insert,
  now,
  record,
  reference,
  requireRow,
  touch,
  valid,
} from '../repositories/schema'
import { accessPatient, can, event, log, notify, taskAllowed, toPatient, type Handlers } from './context'

export const responsibilityHandlers: Handlers<'responsibilities' | 'transferDoctor'> = {
  responsibilities(ctx, _, id) {
    const { db, me } = ctx
    accessPatient(ctx, id)
    return db.responsibilities
      .filter(
        (x) =>
          x.patientId === id &&
          (me.role === 'DOCTOR' || !x.taskId || taskAllowed(me, requireRow(db.tasks, x.taskId))),
      )
      .map((x) => ({
        ...x,
        name: requireRow(db.users, x.userId).name,
        actor: find(db.users, x.changedBy)?.name ?? null,
      }))
      .sort((a, b) => Date.parse(b.validFrom) - Date.parse(a.validFrom))
  },
  transferDoctor(ctx, b, id) {
    const { db, me } = ctx
    can(ctx, 'patient.read')
    // Coordination permits assigning a doctor, without granting chart access.
    const p = requireRow(db.patients, id)
    allow(
      me.role === 'DOCTOR' && me.managedDepartments.includes(p.departmentId),
      '仅获本科室管理授权的医生可以变更主管医生',
    )
    checkVersion(p, b.expectedVersion)
    const next = requireRow(db.users, b.newDoctorId)
    valid(
      next.enabled &&
        next.roles.includes('DOCTOR') &&
        next.departmentId === p.departmentId &&
        next.id !== p.doctorId,
      '请选择本科室其他在职医生',
    )
    const previous = db.responsibilities.find(
      (x) => x.role === 'DOCTOR' && x.patientId === id && !x.validTo,
    )
    ensure(previous && previous.userId === p.doctorId, '原主管责任有变动，请核实档案')
    const at = now(),
      former = p.doctorName
    previous.validTo = at
    touch(previous)
    insert(db.responsibilities, {
      ...record(at),
      patientId: id,
      role: 'DOCTOR',
      taskId: null,
      userId: next.id,
      validFrom: at,
      validTo: null,
      changedBy: me.id,
      reason: b.reason,
    })
    p.doctorId = next.id
    p.doctorName = next.name
    touch(p)
    for (const r of db.rounds.filter((r) => r.patientId === id && r.status === 'OPEN')) {
      touch(r)
      event(ctx, r.id, '主管医生调整', former + ' → ' + next.name, true)
    }
    notify(
      db,
      previous.userId,
      'DOCTOR',
      '患者责任已移交',
      '主管责任已按科室授权移交给 ' + next.name + '。',
      '/doctor/patients',
    )
    notify(db, next.id, 'DOCTOR', '新增负责患者', p.name + ' · ' + b.reason, '/doctor/patients/' + id)
    toPatient(
      db,
      id,
      '主管医生调整',
      '新的主管医生为 ' + next.name + '，随访计划保持不变。',
      '/patient/profile',
    )
    log(ctx, '变更主管医生', id, 'CLINICAL', former + ' → ' + next.name + ' · ' + b.reason)
    return reference(p)
  },
}
