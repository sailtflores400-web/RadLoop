import dayjs from 'dayjs'
import { roles, type Role, type Period } from '@/contracts/base'
import { ceilings, type User, type Patient } from '@/contracts/access'
import type { Report, Task } from '@/contracts/clinical'
import { record, now, requireRow, type DB } from '../repositories/schema'
import type { Job } from '@/contracts/audit'
import { finish } from '../domain/inference'

const stamp = (day: string) => day + 'T08:00:00+08:00'
const relative = (days: number) => dayjs().add(days, 'day').format('YYYY-MM-DD')
export const demoInfo = {
  accounts: [
    { account: 'chen', password: 'Radloop8', label: '陈医生', role: 'DOCTOR' },
    { account: 'li', password: 'Radloop8', label: '李护士', role: 'NURSE' },
    { account: 'zhou', password: 'Radloop8', label: '周护士', role: 'NURSE' },
    { account: '13800000001', password: 'Radloop8', label: '林女士', role: 'PATIENT' },
    { account: 'admin', password: 'Radloop8', label: '系统管理员', role: 'ADMIN' },
  ] satisfies { account: string; password: string; label: string; role: Role }[],
  binding: { name: '林女士', number: 'RL-10001', code: 'RL2026' },
  newPhone: '13900000001',
}
export const samples = [
  {
    kind: 'RECHECK' as const,
    code: 'R2',
    date: '2026-09-12',
    signedAt: '2026-09-12T10:30:00+08:00',
    hospital: '市中心医院',
    content: '胸部 CT 复查。与前片对比，左肺下叶微小结节形态稳定，未见明显增大。双侧胸腔未见积液。',
  },
  {
    kind: 'SUPPLEMENT' as const,
    code: 'S1',
    date: '2026-09-13',
    signedAt: '2026-09-13T11:20:00+08:00',
    hospital: '市中心医院',
    content:
      '补充报告。更正前次评价，右肺上叶结节与 4 月影像对比大小稳定，未见明显变化。建议次年 3 月复查胸部 CT，继续观察右肺上叶结节。',
  },
]
const scenarios = [
  '原始报告与正式会诊',
  '无预约、无任务',
  '已预约、无任务',
  '已分派未签收、无预约',
  '已分派未签收、有预约',
  '已签收、无预约',
  '已签收、有预约',
  '台账不可用',
  '核查范围不完整',
  '外院检查缺少报告',
  '正式计划变更',
  '讨论中未确认计划变更',
  '报告证据冲突',
  '护士交接未完成',
  '独立签发报告',
  '完成后待审下一轮',
  '待补材料',
  '待审核',
  '已完成',
  '待分派',
  '已预约',
  '电话回访',
  '随访归档',
  '待复查',
  '已完成',
  '已完成',
  '已完成',
  '待复查',
  '其他科室',
]
const names = [
  '林女士',
  '吴承安',
  '许书桐',
  '王建明',
  '赵素云',
  '沈文君',
  '周志远',
  '孙明哲',
  '陈清和',
  '郑美芬',
  '徐海宁',
  '余佳宜',
  '冯思源',
  '姚明远',
  '杜若琳',
  '于静',
  '唐晓风',
  '高航',
  '陆长青',
  '张桂兰',
  '梁月',
  '方卓',
  '杨松',
  '朱春雨',
  '秦梦',
  '谢清',
  '施宁',
  '金子涵',
  '顾惟安',
]
const departments = ['放射科', '呼吸内科', '胸外科', '体检中心', '信息管理科']
const users: [string, string, Role, number][] = [
  ['chen', '陈医生', 'DOCTOR', 0],
  ['li', '李护士', 'NURSE', 0],
  ['zhou', '周护士', 'NURSE', 0],
  ['admin', '系统管理员', 'ADMIN', 4],
  ['13800000001', '林女士', 'PATIENT', 0],
  ['13800000002', '吴承安', 'PATIENT', 0],
  ['wu', '吴医生', 'DOCTOR', 1],
  ['sun', '孙护士', 'NURSE', 1],
  ['gao', '高医生', 'DOCTOR', 2],
  ['xu', '徐护士', 'NURSE', 2],
  ['zhang', '张医生', 'DOCTOR', 3],
  ['qian', '钱护士', 'NURSE', 3],
  ['disabled', '停用员工', 'NURSE', 0],
  ['zhao', '赵医生', 'DOCTOR', 0],
]
export function createSeed(): DB {
  const at = stamp('2026-01-01')
  const db: DB = {
    users: [],
    credentials: {},
    sessions: {},
    codes: {},
    bindings: [],
    bindingCodes: {},
    patients: [],
    responsibilities: [],
    departments: departments.map((name, i) => ({
      ...record(at, 'dep' + i),
      name,
      code: 'D00' + (i + 1),
      managerIds: i === 0 ? ['chen'] : [],
      dutyIds: [['li', 'zhou'], ['sun'], ['xu'], ['qian'], []][i],
      parentId: null,
    })),
    policies: roles.map((role) => ({
      ...record(at, role),
      role,
      permissions: [...ceilings[role]],
      scope: ({ ADMIN: 'ORGANIZATION', NURSE: 'TASKS', PATIENT: 'SELF', DOCTOR: 'PATIENTS' } as const)[
        role
      ],
    })),
    cases: [],
    caseVersions: [],
    publications: [],
    receipts: [],
    reports: [],
    reportLinks: [],
    reportVersions: [],
    supplements: [],
    targets: [],
    rounds: [],
    plans: [],
    recommendations: [],
    tasks: [],
    appointments: [],
    changes: [],
    handovers: [],
    assignments: [],
    contacts: [],
    feedback: [],
    requests: [],
    reviews: [],
    events: [],
    jobs: [],
    findings: [],
    analyses: {},
    evidence: [],
    files: [],
    fileData: {},
    notices: [],
    logs: [],
    imports: [],
    failedRows: {},
    idempotency: {},
    settings: {
      ...record(at, 'settings'),
      hospital: '市中心医院',
      contact: '400-000-0186',
      sessionMinutes: 480,
      reminderDays: 3,
      notifications: true,
      maxFileMB: 10,
      aiEnabled: true,
      model: 'Qwen3-32B · FP8',
    },
  }
  users.forEach(([account, name, role, i], n) => {
    const employee = role !== 'PATIENT'
    const u: User = {
      ...record(at, account),
      name,
      account,
      employeeId: employee ? 'emp' + n : null,
      enabled: account !== 'disabled',
      phone: employee ? '1360000' + String(1000 + n) : account,
      forceChange: false,
      departmentId: employee ? 'dep' + i : null,
      departmentName: employee ? departments[i] : null,
      roles: account === 'zhao' ? ['DOCTOR', 'NURSE'] : [role],
      grants: [],
      denials: [],
      managedDepartments: [],
    }
    db.users.push(u)
    db.credentials[u.id] = 'Radloop8'
  })
  names.forEach((name, i) => {
    const created = stamp(i === 0 ? '2026-04-10' : relative(-150 + i * 4))
    const pId = 'patient' + i,
      doctorId = i === 28 ? 'wu' : 'chen',
      dep = i === 28 ? 1 : 0
    const p: Patient = {
      ...record(created, pId),
      name,
      age: i ? 31 + ((i * 7) % 45) : 48,
      sex: i % 2 ? '男' : '女',
      number: 'RL-' + (10001 + i),
      phone: '1380000' + String(i + 1).padStart(4, '0'),
      doctorId,
      doctorName: dep ? '吴医生' : '陈医生',
      departmentId: 'dep' + dep,
      departmentName: departments[dep],
      allergies: '未记录',
      notes: scenarios[i],
      ledger: i === 7 ? 'UNAVAILABLE' : i === 8 ? 'PARTIAL' : 'AVAILABLE',
      coverage: i !== 8,
      nurseNames: [],
    }
    db.patients.push(p)
    db.responsibilities.push({
      ...record(created),
      patientId: pId,
      userId: doctorId,
      role: 'DOCTOR',
      taskId: null,
      changedBy: null,
      reason: '首次建档',
      validFrom: created,
      validTo: null,
    })
    db.bindingCodes[pId] = i === 0 ? 'RL2026' : 'BIND' + (i + 1)
    if (i < 2) db.bindings.push({ ...record(created), userId: p.phone, patientId: pId })
    const targetId = 'target' + i,
      roundId = 'round' + i,
      planId = 'plan' + i,
      taskId = 'task' + i
    const label =
      i === 0 ? '右肺上叶结节' : ['右肺中叶结节', '左肺上叶结节', '右肺下叶结节', '左肺下叶结节'][i % 4]
    db.targets.push({
      ...record(created, targetId),
      patientId: pId,
      label,
      identifier: 'T-' + (1001 + i),
      description: '薄层 CT 序列 3，图像 ' + (31 + i),
    })
    if (i === 0)
      db.targets.push({
        ...record(created, 'otherTarget'),
        patientId: pId,
        label: '左肺下叶结节',
        identifier: 'T-2001',
        description: '薄层 CT 序列 3，图像 126',
      })
    const exam = '胸部 CT',
      due = relative([5, 12, 16, 3, 7, -2, 2, -6, 5, -1][i % 10])
    const period: Period =
      i === 0
        ? { precision: 'MONTH', month: '2026-09' }
        : { precision: 'RANGE', start: relative(dayjs(due).diff(dayjs(relative(0)), 'day') - 10), end: due }
    function addReport(
      code: string,
      kind: Report['kind'],
      content: string,
      signedAt: string,
      targets: string[] = [targetId],
      discussion = false,
    ) {
      const rid = 'report' + code,
        vid = rid + 'v1'
      db.reports.push({
        ...record(signedAt, rid),
        code,
        patientId: pId,
        kind,
        roundId: i === 14 ? null : roundId,
        hospital: db.settings.hospital,
        exam,
        examDate: signedAt.slice(0, 10),
        currentVersionId: vid,
        status:
          kind === 'RECHECK' && i === 16
            ? 'NEEDS_SUPPLEMENT'
            : kind === 'RECHECK' && i === 17
              ? 'PENDING_CHECK'
              : 'VERIFIED',
        source: 'HOSPITAL',
        checkNote: '',
      })
      db.reportVersions.push({
        ...record(signedAt, vid),
        reportId: rid,
        patientId: pId,
        content,
        signedAt,
        receivedAt: dayjs(signedAt).add(2, 'hour').toISOString(),
        fileIds: [],
        targetIds: targets,
        conclusion: discussion ? 'DISCUSSION' : 'CONFIRMED',
        previousVersionId: null,
      })
      return { vid, rid }
    }
    const content =
      i === 0
        ? '影像所见：右肺上叶见磨玻璃结节，约 6 mm。\n诊断意见：建议 2026 年 10 月复查胸部 CT，重点关注右肺上叶结节。'
        : label + '，边界清晰，建议 ' + dayjs(due).format('YYYY 年 M 月') + '复查胸部 CT。'
    const orig = addReport(i === 0 ? 'R1' : 'R' + (100 + i), 'ORIGINAL', content, created)
    let source = orig.vid
    if ([0, 10, 11].includes(i)) {
      const opinion =
        i === 0
          ? '多学科会诊意见：结合既往影像及风险评估，正式将胸部 CT 复查提前至 2026 年 9 月，重点复核右肺上叶结节。'
          : i === 11
            ? '讨论中，拟提前至下月复查，尚未确认。'
            : '正式将复查调整至 ' + dayjs(due).format('YYYY 年 M 月') + '。'
      const consult = addReport(
        i === 0 ? 'M1' : 'M' + i,
        'CONSULT',
        opinion,
        i === 0 ? stamp('2026-04-15') : dayjs(created).add(3, 'days').toISOString(),
        [targetId],
        i === 11,
      )
      if (i !== 11) {
        source = consult.vid
        db.plans.push({
          ...record(created, 'old' + i),
          roundId,
          doctorId,
          exam,
          period: {
            precision: 'MONTH',
            month: i === 0 ? '2026-10' : dayjs(due).add(1, 'month').format('YYYY-MM'),
          },
          requirements: '按原报告复查',
          status: 'SUPERSEDED',
          sourceVersionId: orig.vid,
          previousId: null,
        })
      }
    }
    if (i === 14) return
    const completed = [15, 18, 22, 24, 25, 26].includes(i)
    const caseId = i === 0 ? null : 'case' + i,
      requirements = '请携带既往影像资料，重点复核' + label + '。'
    const planAt = i === 0 ? stamp('2026-04-15') : created
    if (caseId) {
      const vid = 'caseVersion' + i,
        pubId = 'pub' + i,
        status = i % 7 === 0 ? 'DRAFT' : 'PUBLISHED'
      db.cases.unshift({
        ...record(created, caseId),
        number: 'BL-' + (20260000 + i),
        patientId: pId,
        doctorId,
        currentVersionId: vid,
        status,
      })
      db.caseVersions.push({
        ...record(created, vid),
        caseId,
        patientId: pId,
        authorId: doctorId,
        reason: '',
        exam,
        examDate: created.slice(0, 10),
        content,
        department: p.departmentName,
        reportIds: [orig.rid],
        reportVersionIds: [orig.vid],
        fileIds: [],
        opinion: '建议按时复查，携带原始影像进行对比。',
        targetLabel: label,
        targetId,
        period,
        requirements,
      })
      if (status === 'PUBLISHED') {
        db.publications.push({
          ...record(created, pubId),
          caseId,
          caseVersionId: vid,
          publisherId: doctorId,
          publisherName: p.doctorName,
          status: 'PUBLISHED',
          reason: '',
        })
        db.receipts.push({
          ...record(created),
          publicationId: pubId,
          caseVersionId: vid,
          patientId: pId,
          status: i % 3 ? 'ACKNOWLEDGED' : 'PENDING',
          receivedAt: i % 3 ? created : null,
          userId: i === 1 ? p.phone : null,
        })
      }
    }
    const completedAt = completed ? stamp(relative(-3)) : null
    db.rounds.push({
      ...record(planAt, roundId),
      patientId: pId,
      targetId,
      sequence: 1,
      resultUnderReview: false,
      status: completed ? 'COMPLETED' : 'OPEN',
      caseId,
      result: completed ? '本轮影像复核完成，原目标评价稳定。' : '',
      completedAt,
    })
    db.plans.push({
      ...record(planAt, planId),
      doctorId,
      roundId,
      exam,
      period,
      requirements,
      status: 'ACTIVE',
      sourceVersionId: source,
      previousId: source === orig.vid ? null : 'old' + i,
    })
    db.events.push({
      at: planAt,
      actor: p.doctorName,
      roundId,
      title: '医生发布计划',
      description: requirements,
      public: true,
    })
    const booked = [2, 4, 6, 13, 20, 21, 23, 27].includes(i)
    if (booked)
      db.appointments.push({
        ...record(created, 'appt' + i),
        patientId: pId,
        roundId,
        exam,
        hospital: db.settings.hospital,
        date: due,
        slot: i % 2 ? '09:30' : '14:00',
        status: 'BOOKED',
        reason: '',
      })
    if ([0, 1, 2, 7, 8, 10, 11].includes(i)) return
    const status: Task['status'] = completed
      ? 'COMPLETED'
      : [3, 4].includes(i)
        ? 'PENDING_ACCEPTANCE'
        : i === 19
          ? 'PENDING_ASSIGNMENT'
          : i === 12
            ? 'PENDING_REVIEW'
            : 'IN_PROGRESS'
    const nurse = dep ? 'sun' : i === 23 ? 'zhou' : 'li'
    const ownerId = ['PENDING_ACCEPTANCE', 'PENDING_ASSIGNMENT'].includes(status) ? null : nurse
    const assignedId = i === 19 ? null : nurse
    db.tasks.push({
      ...record(created, taskId),
      patientId: pId,
      roundId,
      planId,
      departmentId: p.departmentId,
      status,
      ownerId,
      assignedId,
      appointmentId: booked ? 'appt' + i : null,
      acceptedAt: ownerId ? created : null,
    })
    if (assignedId)
      db.assignments.push({
        ...record(created),
        taskId,
        nurseId: assignedId,
        actorId: doctorId,
        kind: 'ASSIGN',
        handoverId: null,
      })
    if (ownerId) {
      db.assignments.push({
        ...record(created),
        taskId,
        nurseId: ownerId,
        actorId: ownerId,
        kind: 'ACCEPT',
        handoverId: null,
      })
      db.responsibilities.push({
        ...record(created),
        patientId: pId,
        userId: ownerId,
        role: 'NURSE',
        taskId,
        changedBy: ownerId,
        reason: '任务签收',
        validFrom: created,
        validTo: completedAt,
      })
      db.events.push({
        at: created,
        actor: ownerId === 'li' ? '李护士' : '值班护士',
        roundId,
        title: '任务签收',
        description: '已接手随访工作',
        public: true,
      })
      if (i % 2 === 0)
        db.contacts.push({
          ...record(created),
          patientId: pId,
          taskId,
          author: '李护士',
          kind: 'PHONE',
          content: '电话确认复查安排，已告知携带既往资料。',
        })
    }
    if (i === 13)
      db.handovers.push({
        ...record(stamp(relative(-1))),
        taskId,
        fromId: 'li',
        toId: 'zhou',
        fromName: '李护士',
        toName: '周护士',
        patientName: p.name,
        reason: '轮班交接',
        done: '已完成首次回访',
        remaining: '确认复查到院情况',
        status: 'PENDING',
        response: '',
        decidedAt: null,
      })
    if ([6, 9, 13, 20, 21].includes(i))
      db.feedback.push({
        ...record(stamp(relative(-(i % 3)))),
        patientId: pId,
        patientName: p.name,
        taskId,
        content:
          i === 9
            ? '已在外院做了检查，但报告还没有拿到。'
            : i === 6
              ? '复查需要提前到医院报到吗？'
              : '已收到提醒，希望确认检查的具体时间。',
        status: 'OPEN',
        replies: [],
      })
    if ([12, 16, 17].includes(i) || completed) {
      const info = addReport(
        'F' + i,
        'RECHECK',
        i === 12
          ? '报告所述部位与原影像不符，左肺下叶未见异常。'
          : i === 16
            ? '外院检查报告缺少目标部位。'
            : label + '与前片对比稳定。' + (i === 15 ? '建议次年 3 月复查胸部 CT。' : ''),
        stamp(relative(-4)),
        i === 12 || i === 16 ? [] : [targetId],
      )
      if (completed)
        db.reviews.push({
          ...record(completedAt!),
          roundId,
          doctorId,
          decision: 'CONFIRM_COMPLETE',
          evidenceIds: [info.vid],
          comment: '本轮影像复核完成，原目标评价稳定。',
        })
      if (i === 16)
        db.requests.push({
          ...record(stamp(relative(-2))),
          roundId,
          reason: '请补充包含原目标的完整影像报告',
          author: '陈医生',
          reportVersionId: info.vid,
          status: 'OPEN',
        })
    }
  })
  for (const [i, action] of [
    '签收随访任务',
    '发布病例单',
    '完成材料核对',
    '提交医疗审核',
    '确认本轮完成',
    '更新值守人员',
    '导入签发报告',
    '发起智能核查',
  ].entries()) {
    const u = db.users[[1, 0, 1, 1, 0, 3, 3, 0][i]]
    db.logs.unshift({
      ...record(
        dayjs()
          .subtract(9 - i, 'hour')
          .toISOString(),
      ),
      actorId: u.id,
      actor: u.name,
      role: u.roles[0],
      action,
      resource: '',
      category: i === 7 ? 'AI' : i > 4 ? 'SYSTEM' : 'CLINICAL',
      requestId: crypto.randomUUID(),
      details: '',
    })
  }
  db.imports.push({
    ...record(),
    source: 'REPORT',
    fileName: '影像中心 · 首次同步',
    coverage: '已接入院内签发报告',
    status: 'SUCCEEDED',
    count: db.reports.length,
    errors: [],
    retryOf: null,
  })
  db.notices.push({
    ...record(),
    userId: '13800000001',
    role: 'PATIENT',
    title: '复查计划已更新',
    content: '医生已根据会诊意见将复查提前至 9 月，请查看计划。',
    kind: '医生通知',
    route: '/patient/followups/round0',
    readAt: null,
  })
  seedFindings(db)
  db.jobs.unshift({
    ...record(),
    scope: 'PATIENT',
    doctorId: db.patients[0].doctorId,
    patientId: db.patients[0].id,
    from: null,
    to: null,
    status: 'FAILED',
    versionIds: db.reports.filter((d) => d.patientId === db.patients[0].id).map((d) => d.currentVersionId),
    processed: 0,
    errors: ['演示故障 · 推理服务连接超时'],
    finishedAt: now(),
    retryOf: null,
  })
  return db
}

function seedFindings(db: DB) {
  // Preserve a real queue history, including successful checks with no findings.
  const patients = db.patients.slice(1).filter((p) => p.doctorId === db.users[0].id)
  for (const [i, patient] of patients.entries()) {
    const docs = db.reports.filter((d) => d.patientId === patient.id)
    if (!docs.length) continue
    const planned = dayjs().subtract((patients.length - i) * 5 + (i % 4), 'hour')
    const lastReceipt = Math.max(
      ...docs.map((d) => Date.parse(requireRow(db.reportVersions, d.currentVersionId).receivedAt)),
    )
    const start = dayjs(Math.max(planned.valueOf(), lastReceipt))
    const job: Job = {
      ...record(start.toISOString()),
      doctorId: patient.doctorId,
      scope: 'PATIENT',
      patientId: patient.id,
      from: null,
      to: null,
      status: 'RUNNING',
      versionIds: docs.map((d) => d.currentVersionId),
      processed: 0,
      errors: [],
      finishedAt: null,
      retryOf: null,
    }
    db.jobs.unshift(job)
    finish(db, job)
    job.finishedAt = job.updatedAt = start.add(3, 'second').toISOString()
    for (const f of db.findings.filter((f) => f.jobId === job.id))
      f.createdAt = f.updatedAt = job.finishedAt
  }
}
