import type { CaseInput } from '@/contracts/clinical'
import {
  allow,
  checkVersion,
  ensure,
  insert,
  now,
  record,
  reference,
  requireRow,
  touch,
  valid,
  type Row,
} from '../repositories/schema'
import {
  accessPatient,
  can,
  doctorPatient,
  event,
  filters,
  log,
  matches,
  notify,
  paginate,
  patientAllowed,
  toPatient,
  type Context,
  type Handlers,
} from './context'
import { caseAllowed, caseView, historyView, patientView, reportAllowed } from './views'
function referenced({ db }: Context, id: string) {
  return (
    db.caseVersions.some((v) => v.fileIds.includes(id)) ||
    db.reportVersions.some((v) => v.fileIds.includes(id))
  )
}
export function checkFiles(ctx: Context, ids: string[], inherited: string[] = []) {
  valid(new Set(ids).size === ids.length, '请移除重复附件')
  for (const fid of ids) {
    if (inherited.includes(fid)) continue
    allow(requireRow(ctx.db.files, fid).ownerId === ctx.me.id, '附件不属于当前账号')
    ensure(!referenced(ctx, fid), '附件已用于其他医疗记录，请重新上传', 'FILE_REFERENCED')
  }
}
function validateLinks(ctx: Context, b: CaseInput) {
  const { reportIds, reportVersionIds, patientId } = b
  valid(
    reportIds.length === reportVersionIds.length && new Set(reportIds).size === reportIds.length,
    '关联报告与版本必须一一对应',
  )
  if (reportIds.length) can(ctx, 'report.read')
  for (const [index, id] of reportIds.entries()) {
    const d = requireRow(ctx.db.reports, id)
    valid(d.patientId === patientId, '关联报告不属于该档案')
    ensure(
      d.currentVersionId === reportVersionIds[index],
      '关联报告已更正，请重新选择最新版本并核实报告原文',
      'REPORT_CHANGED',
    )
  }
}
function save(ctx: Context, b: CaseInput, row?: Row<'cases'>, reason = '') {
  const { db, me } = ctx
  const p = doctorPatient(ctx, b.patientId)
  if (row) ensure(row.patientId === b.patientId, '保存后不能修改所属患者')
  if (b.targetId) valid(requireRow(db.targets, b.targetId).patientId === p.id, '复查对象不属于该档案')
  validateLinks(ctx, b)
  checkFiles(ctx, b.fileIds, row ? requireRow(db.caseVersions, row.currentVersionId).fileIds : [])
  const sheet =
    row ??
    insert(db.cases, {
      ...record(),
      number: 'BL-' + String(Date.now()).slice(-10),
      patientId: p.id,
      doctorId: me.id,
      currentVersionId: '',
      status: 'DRAFT',
    })
  const v = insert(db.caseVersions, {
    ...record(),
    ...b,
    version: db.caseVersions.filter((x) => x.caseId === sheet.id).length + 1,
    authorId: me.id,
    caseId: sheet.id,
    reason,
  })
  sheet.currentVersionId = v.id
  if (row) touch(row)
  return sheet
}
function publish(ctx: Context, row: Row<'cases'>, correction = false) {
  const { db, me } = ctx,
    p = doctorPatient(ctx, row.patientId)
  ensure(row.status === 'DRAFT', '只允许发布草稿')
  const v = requireRow(db.caseVersions, row.currentVersionId)
  validateLinks(ctx, v)
  const pub = insert(db.publications, {
    ...record(),
    caseVersionId: v.id,
    caseId: row.id,
    publisherId: me.id,
    publisherName: me.name,
    status: 'PUBLISHED',
    reason: v.reason,
  })
  insert(db.receipts, {
    ...record(),
    publicationId: pub.id,
    caseVersionId: v.id,
    patientId: p.id,
    status: 'PENDING',
    receivedAt: null,
    userId: null,
  })
  row.status = 'PUBLISHED'
  touch(row)
  const open = db.rounds.filter(
    (r) => r.patientId === p.id && r.status === 'OPEN' && r.targetId === v.targetId,
  )
  if (open.length === 1 && !open[0].caseId) {
    open[0].caseId = row.id
    touch(open[0])
  }
  toPatient(
    db,
    p.id,
    correction ? '病例单已更正，请重新确认' : '收到新病例单',
    me.name + ' 发布了「' + v.exam + '」病例单。',
    '/patient/cases/' + row.id,
  )
  log(
    ctx,
    correction ? '更正并重新发布' : '发布病例单',
    row.id,
    'CLINICAL',
    row.number + ' · V' + v.version,
  )
  return reference(row)
}
function editable(ctx: Context, id: string, version: number, draft = true) {
  const row = requireRow(ctx.db.cases, id)
  doctorPatient(ctx, row.patientId)
  checkVersion(row, version)
  ensure(row.status === (draft ? 'DRAFT' : 'PUBLISHED'), draft ? '仅草稿可操作' : '请选择已发布的病例单')
  return row
}
function getCase(ctx: Context, _: object, id: string) {
  const row = requireRow(ctx.db.cases, id)
  allow(caseAllowed(ctx, row))
  return caseView(ctx, row)
}
export const caseHandlers: Handlers<
  | 'patients'
  | 'patient'
  | 'targets'
  | 'createTarget'
  | 'cases'
  | 'case'
  | 'preview'
  | 'versions'
  | 'createCase'
  | 'updateCase'
  | 'deleteCase'
  | 'publish'
  | 'publishForm'
  | 'withdraw'
  | 'correct'
  | 'acknowledge'
  | 'upload'
  | 'discardFile'
  | 'download'
> = {
  patients(ctx, q) {
    return paginate(
      ctx.db.patients
        .filter(
          (p) =>
            patientAllowed(ctx, p) &&
            matches(q, p.name, p.number, p.phone, p.notes) &&
            (!q.status || p.ledger === q.status) &&
            (!q.kind || p.sex === q.kind) &&
            (!q.departmentId || p.departmentId === q.departmentId),
        )
        .map((p) => patientView(ctx.db, p)),
      q,
    )
  },
  patient(ctx, _, id) {
    can(ctx, ctx.me.role === 'PATIENT' ? 'patient.self' : 'patient.read')
    const p = patientView(ctx.db, accessPatient(ctx, id))
    if (ctx.me.role === 'PATIENT') {
      p.notes = ''
      p.ledger = 'AVAILABLE'
      p.coverage = true
    }
    return p
  },
  targets(ctx, q) {
    return paginate(
      ctx.db.targets.filter(
        (t) =>
          patientAllowed(ctx, requireRow(ctx.db.patients, t.patientId)) &&
          filters(q, t) &&
          matches(q, t.label, t.identifier),
      ),
      q,
    )
  },
  createTarget(ctx, b) {
    doctorPatient(ctx, b.patientId)
    const t = insert(ctx.db.targets, { ...record(), ...b, identifier: 'T-' + Date.now() })
    log(ctx, '新建随访对象', t.id)
    return reference(t)
  },
  cases(ctx, q) {
    const rows = ctx.db.cases
      .filter((r) => caseAllowed(ctx, r) && filters({ ...q, kind: undefined }, r))
      .map((r) => caseView(ctx, r))
    return paginate(
      rows
        .filter(
          (r) =>
            matches(q, r.patient.name, r.number, r.current.exam, r.patient.doctorName) &&
            (!q.kind || q.kind === r.receipt?.status),
        )
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      q,
    )
  },
  case: getCase,
  preview: getCase,
  versions(ctx, _, id) {
    const r = requireRow(ctx.db.cases, id)
    allow(caseAllowed(ctx, r))
    return ctx.db.caseVersions.filter((v) => v.caseId === id).map((v) => historyView(ctx.db, v))
  },
  createCase(ctx, b) {
    const row = save(ctx, b)
    log(ctx, '新建病例单草稿', row.id)
    return reference(row)
  },
  updateCase(ctx, { expectedVersion, ...b }, id) {
    const row = save(ctx, b, editable(ctx, id, expectedVersion))
    log(ctx, '编辑病例单草稿', row.id)
    return reference(row)
  },
  deleteCase(ctx, b, id) {
    const row = editable(ctx, id, b.expectedVersion)
    ctx.db.cases = ctx.db.cases.filter((c) => c !== row)
    ctx.db.caseVersions = ctx.db.caseVersions.filter((v) => v.caseId !== id)
    log(ctx, '删除病例单草稿', id)
    return { message: '草稿已删除' }
  },
  publish: (ctx, b, id) => publish(ctx, editable(ctx, id, b.expectedVersion)),
  publishForm(ctx, b) {
    can(ctx, 'caseSheet.create')
    return publish(
      ctx,
      save(ctx, b.draft, 'caseId' in b ? editable(ctx, b.caseId, b.expectedVersion) : undefined),
    )
  },
  withdraw(ctx, b, id) {
    const { db } = ctx,
      r = editable(ctx, id, b.expectedVersion, false)
    const pub = db.publications.find((x) => x.caseVersionId === r.currentVersionId)!
    pub.status = 'WITHDRAWN'
    pub.reason = b.reason
    touch(pub)
    r.status = 'WITHDRAWN'
    touch(r)
    toPatient(db, r.patientId, '病例单已撤回', b.reason, '/patient/cases')
    log(ctx, '撤回病例单', id, 'CLINICAL', b.reason)
    return reference(r)
  },
  correct(ctx, { expectedVersion, reason, ...b }, id) {
    const { db } = ctx,
      r = editable(ctx, id, expectedVersion, false)
    const pub = db.publications.find((x) => x.caseVersionId === r.currentVersionId)!
    pub.status = 'SUPERSEDED'
    touch(pub)
    r.status = 'DRAFT'
    return publish(ctx, save(ctx, b, r, reason), true)
  },
  acknowledge(ctx, b, id) {
    const { db, me } = ctx,
      r = requireRow(db.cases, id)
    allow(caseAllowed(ctx, r))
    checkVersion(r, b.expectedVersion)
    const pub = requireRow(db.publications, b.publicationId)
    ensure(
      pub.caseVersionId === r.currentVersionId && pub.status === 'PUBLISHED',
      '发布版本已失效，请重新查看',
    )
    const receipt = db.receipts.find((x) => x.publicationId === pub.id)!
    ensure(receipt.status === 'PENDING', '此版本已确认接收')
    receipt.status = 'ACKNOWLEDGED'
    receipt.receivedAt = now()
    receipt.userId = me.id
    touch(receipt)
    touch(r)
    notify(
      db,
      requireRow(db.patients, r.patientId).doctorId,
      'DOCTOR',
      '患者已确认接收',
      me.name + ' 已确认病例单 ' + r.number,
      '/doctor/cases/' + id,
    )
    for (const round of db.rounds.filter((x) => x.caseId === r.id))
      event(ctx, round.id, '患者确认', r.number, true)
    log(ctx, '确认接收病例单', id)
    return reference(r)
  },
  upload(ctx, b) {
    const { db, me } = ctx
    if (me.role === 'PATIENT') allow(me.patientId, '请先绑定患者档案')
    const file = b.file
    valid(
      file.size > 0 && file.size <= db.settings.maxFileMB * 1024 * 1024,
      '文件为空或超过 ' + db.settings.maxFileMB + ' MB 限制',
    )
    valid(
      ['image/png', 'image/jpeg', 'application/pdf', 'text/plain'].includes(file.type),
      '仅支持 PNG、JPEG、PDF 或 TXT',
    )
    valid(file.name.length <= 80 && ctx.fileBase64, '文件名过长或文件不可读')
    const f = insert(db.files, {
      ...record(),
      ownerId: me.id,
      name: file.name,
      type: file.type,
      size: file.size,
    })
    db.fileData[f.id] = ctx.fileBase64
    log(ctx, '上传附件', f.id)
    return f
  },
  discardFile(ctx, b, id) {
    const { db, me } = ctx,
      f = requireRow(db.files, id)
    allow(f.ownerId === me.id)
    checkVersion(f, b.expectedVersion)
    ensure(!referenced(ctx, id), '已进入医疗文档版本的附件不能移除', 'FILE_REFERENCED')
    db.files = db.files.filter((file) => file.id !== id)
    delete db.fileData[id]
    log(ctx, '移除临时附件', id)
    return { message: '临时附件已移除' }
  },
  download(ctx, _, id) {
    const { db, me } = ctx,
      file = requireRow(db.files, id)
    // Upload ownership only covers a staged file. Once committed, check the current
    // medical scope even for the uploader, especially after a handover.
    const staged = file.ownerId === me.id && !referenced(ctx, id)
    const hasCase =
      me.permissions.includes('caseSheet.read') &&
      db.caseVersions.some((v) => {
        if (!v.fileIds.includes(id)) return false
        const c = requireRow(db.cases, v.caseId)
        return (me.role === 'DOCTOR' || v.id === c.currentVersionId) && caseAllowed(ctx, c)
      })
    const hasReport =
      me.permissions.includes('report.read') &&
      db.reportVersions.some((v) => {
        if (!v.fileIds.includes(id)) return false
        const r = requireRow(db.reports, v.reportId)
        return (me.role === 'DOCTOR' || v.id === r.currentVersionId) && reportAllowed(ctx, r)
      })
    allow(staged || hasCase || hasReport)
    return { file, base64: db.fileData[id] }
  },
}
