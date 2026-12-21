import dayjs from 'dayjs'
import type { Dashboard, Metric, Todo, Series } from '@/contracts/operations'
import type { Entity } from '@/contracts/base'
import { allow, checkVersion, now, reference, requireRow, touch } from '../repositories/schema'
import { advanceJobs } from './inference'
import {
  can,
  filters,
  matches,
  myFeedback,
  paginate,
  patientAllowed,
  roundAllowed,
  type Context,
  type Handlers,
} from './context'
import { taskView, appointmentView, caseAllowed, caseView, overdue, roundView } from './views'
import { visibleFindings } from './audit'
import { telemetry } from '../fixtures/telemetry'
import { endOf, periodText } from '@/utils/period'
function metric(label: string, value: number, route = '', unit = ''): Metric {
  return { label, value, route, unit }
}
function trend(items: Entity[]): Series[] {
  return Array.from({ length: 6 }, (_, i) => {
    const month = dayjs().subtract(5 - i, 'months')
    return {
      label: month.format('M月'),
      value: items.filter((x) => dayjs(x.createdAt).isSame(month, 'month')).length,
    }
  })
}
function grouped(statuses: string[], values: string[]): Series[] {
  return statuses.map((label) => ({ label, value: values.filter((v) => v === label).length }))
}
function overview(ctx: Context): Dashboard {
  const { db, me } = ctx,
    role = me.role,
    admin = role === 'ADMIN',
    doctor = role === 'DOCTOR',
    nurse = role === 'NURSE'
  const permitted = (key: (typeof me.permissions)[number]) => me.permissions.includes(key)
  const patients = admin ? [] : db.patients.filter((p) => patientAllowed(ctx, p))
  const rounds = permitted('followup.read')
    ? db.rounds.filter((r) => roundAllowed(ctx, r)).map((r) => roundView(ctx, r))
    : []
  const tasks = rounds.flatMap((r) => (r.task ? [r.task] : []))
  const cases = permitted('caseSheet.read')
    ? db.cases
        .filter((c) => caseAllowed(ctx, c))
        .map((c) => caseView(ctx, c))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    : []
  const appointments = permitted('appointment.read')
    ? db.appointments
        .filter((a) => a.status === 'BOOKED' && rounds.some((r) => r.id === a.roundId))
        .map((a) => appointmentView(db, a))
        .sort((a, b) => a.date.localeCompare(b.date))
    : []
  const feedback = permitted('feedback.manage') ? db.feedback.filter((f) => myFeedback(ctx, f)) : []
  const pending = permitted('audit.read')
    ? visibleFindings(ctx).filter((f) => f.status === 'PENDING_REVIEW')
    : []
  const todos: Todo[] = []
  const add = (
    row: Entity,
    title: string,
    kind: string,
    detail: string,
    route: string,
    priority: Todo['priority'] = 'NORMAL',
  ) => todos.push({ id: kind + row.id, title, kind, detail, route, at: row.updatedAt, priority })
  if (doctor) {
    for (const t of tasks) {
      if (t.status === 'PENDING_REVIEW')
        add(
          t,
          t.patient.name + ' · ' + t.plan.exam,
          '报告审核',
          '复查材料已核对',
          '/doctor/followups/' + t.roundId,
          'HIGH',
        )
      if (t.status === 'PENDING_ASSIGNMENT')
        add(
          t,
          t.patient.name + ' · 待分派责任护士',
          '任务分派',
          t.plan.exam,
          '/doctor/followups/' + t.roundId,
        )
    }
    if (permitted('appointment.read'))
      for (const c of db.changes.filter(
        (c) => c.status === 'PROCESSING' && tasks.some((t) => t.id === c.taskId),
      ))
        add(
          c,
          requireRow(db.patients, c.patientId).name + ' · 改期审批',
          '改期申请',
          c.desiredDate,
          '/doctor/followups/' + requireRow(db.tasks, c.taskId).roundId,
          'HIGH',
        )
    for (const f of pending) {
      const target =
        permitted('followup.read') &&
        db.targets.find((t) => t.id === f.targetId && t.patientId === f.patientId)
      add(
        f,
        requireRow(db.patients, f.patientId).name +
          ' · ' +
          {
            MISSING: '疑似漏登',
            PLAN_CHANGE: '计划变更',
            INSUFFICIENT: '完成依据不足',
            DATA_GAP: '数据缺失',
            NEXT_ROUND: '下一轮建议',
          }[f.kind],
        '智能核查',
        target ? [f.summary, target.label, target.identifier].join(' · ') : f.summary,
        '/doctor/audit/' + f.id,
        f.kind === 'INSUFFICIENT' ? 'HIGH' : 'NORMAL',
      )
    }
    for (const f of feedback.filter(
      (f) =>
        f.status === 'ESCALATED' ||
        (f.status !== 'RESOLVED' &&
          !['IN_PROGRESS', 'PENDING_REVIEW'].includes(requireRow(db.tasks, f.taskId).status)),
    ))
      add(
        f,
        f.patientName + ' · 患者反馈',
        '患者反馈',
        f.content,
        '/doctor/patients/' + f.patientId + '?tab=feedback',
      )
    for (const c of cases.filter((c) => c.status === 'DRAFT'))
      add(c, c.patient.name + ' · 编辑病例单', '草稿待发布', c.current.exam, '/doctor/cases/' + c.id, 'LOW')
  }
  if (nurse) {
    for (const t of tasks) {
      const url = '/nurse/tasks/' + t.roundId
      const detail = t.target.label + ' · 第 ' + t.round.sequence + ' 轮 · ' + t.plan.exam
      if (t.status === 'PENDING_ACCEPTANCE' && t.assignedId === me.id)
        add(t, t.patient.name + ' · 新任务待签收', '任务签收', t.plan.exam, url, 'HIGH')
      if (t.status === 'IN_PROGRESS' && t.ownerId === me.id) {
        if (t.needsSupplement) add(t, t.patient.name + ' · 追踪补充材料', '待补材料', detail, url, 'HIGH')
        else if (t.overdue)
          add(t, t.patient.name + ' · 复查已逾期', '逾期跟进', periodText(t.plan.period), url, 'HIGH')
        else if (
          (t.appointment?.date ?? endOf(t.plan.period)) <=
          dayjs().add(db.settings.reminderDays, 'day').format('YYYY-MM-DD')
        )
          add(
            t,
            t.patient.name + ' · 复查临近',
            '复查提醒',
            t.appointment?.date ?? periodText(t.plan.period),
            url,
            'HIGH',
          )
        else if (!t.contacted) add(t, t.patient.name + ' · 首次回访', '待联系', detail, url)
        else if (!t.appointment) add(t, t.patient.name + ' · 协调复查预约', '预约登记', detail, url)
      }
    }
    if (permitted('report.read'))
      for (const d of db.reports.filter(
        (d) =>
          ['SUBMITTED', 'PENDING_CHECK'].includes(d.status) &&
          tasks.some((t) => t.roundId === d.roundId && t.ownerId === me.id),
      ))
        add(
          d,
          requireRow(db.patients, d.patientId).name + ' · 材料待核对',
          '报告核对',
          d.exam,
          '/nurse/reports/' + d.id,
          'HIGH',
        )
    if (permitted('appointment.read'))
      for (const c of db.changes.filter(
        (c) => c.status === 'PENDING' && tasks.some((t) => t.id === c.taskId && t.ownerId === me.id),
      ))
        add(
          c,
          requireRow(db.patients, c.patientId).name + ' · 改期申请',
          '改期申请',
          c.desiredDate,
          '/nurse/tasks/' + requireRow(db.tasks, c.taskId).roundId,
          'HIGH',
        )
    if (permitted('handover.read'))
      for (const h of db.handovers.filter((h) => h.toId === me.id && h.status === 'PENDING'))
        add(h, h.fromName + ' · 待接收交接', '任务交接', h.remaining, '/nurse/handovers')
    for (const f of feedback.filter((f) => f.status === 'OPEN' || f.status === 'REPLIED'))
      add(f, f.patientName + ' · 新反馈', '患者反馈', f.content, '/nurse/feedback')
  }
  if (role === 'PATIENT') {
    for (const c of cases.filter((c) => c.receipt?.status === 'PENDING'))
      add(
        c,
        c.current.exam + '病例单待确认',
        '病例单',
        c.patient.doctorName + ' 发布',
        '/patient/cases/' + c.id,
        'HIGH',
      )
    if (permitted('report.read'))
      for (const r of rounds) {
        const t = r.task
        if (t?.status !== 'IN_PROGRESS') continue
        const repeated = tasks.some(
          (other) =>
            other.id !== t.id &&
            other.status === 'IN_PROGRESS' &&
            other.target.label === t.target.label &&
            other.round.sequence === t.round.sequence &&
            other.plan.exam === t.plan.exam,
        )
        const detail =
          t.target.label +
          ' · 第 ' +
          t.round.sequence +
          ' 轮 · ' +
          t.plan.exam +
          (repeated ? ' · ' + t.target.identifier : '')
        if (t.needsSupplement)
          add(t, '请补充复查材料', '待补材料', detail, '/patient/upload?round=' + t.roundId, 'HIGH')
        else if (r.materialReceipt === 'NONE')
          add(t, '检查后请上传报告', '报告提交', detail, '/patient/upload?round=' + t.roundId)
      }
  }
  todos.sort(
    (a, b) =>
      ['HIGH', 'NORMAL', 'LOW'].indexOf(a.priority) - ['HIGH', 'NORMAL', 'LOW'].indexOf(b.priority) ||
      b.at.localeCompare(a.at),
  )
  const metrics: Metric[] = doctor
    ? [
        metric('负责患者', patients.length, '/doctor/patients'),
        metric('病例单总数', cases.length, '/doctor/cases'),
        metric('待处理事项', todos.length, '/doctor/todos'),
        metric(
          '已完成随访',
          tasks.filter((t) => t.status === 'COMPLETED').length,
          '/doctor/followups?status=COMPLETED',
        ),
        metric(
          '疑似漏登',
          pending.filter((f) => f.kind === 'MISSING').length,
          '/doctor/audit?kind=MISSING',
        ),
        metric(
          '完成依据不足',
          pending.filter((f) => f.kind === 'INSUFFICIENT').length,
          '/doctor/audit?kind=INSUFFICIENT',
        ),
      ]
    : nurse
      ? [
          metric(
            '负责患者',
            new Set(
              tasks
                .filter((t) => t.ownerId === me.id && !['CANCELLED', 'COMPLETED'].includes(t.status))
                .map((t) => t.patientId),
            ).size,
            '/nurse/patients',
          ),
          metric(
            '待签收',
            tasks.filter((t) => t.status === 'PENDING_ACCEPTANCE' && t.assignedId === me.id).length,
            '/nurse/tasks?status=PENDING_ACCEPTANCE',
          ),
          metric(
            '待联系',
            tasks.filter((t) => t.status === 'IN_PROGRESS' && !t.contacted).length,
            '/nurse/tasks?kind=UNCONTACTED',
          ),
          metric(
            '待复查',
            tasks.filter((t) => t.status === 'IN_PROGRESS' && !t.needsSupplement).length,
            '/nurse/tasks?kind=AWAITING_EXAM',
          ),
          metric('待补材料', tasks.filter((t) => t.needsSupplement).length, '/nurse/tasks?kind=SUPPLEMENT'),
          metric('逾期未处理', tasks.filter((t) => t.overdue).length, '/nurse/tasks?kind=OVERDUE'),
        ]
      : admin
        ? [
            metric(
              '医生账号',
              db.users.filter((u) => u.roles.includes('DOCTOR')).length,
              '/admin/users?kind=DOCTOR',
            ),
            metric(
              '护士账号',
              db.users.filter((u) => u.roles.includes('NURSE')).length,
              '/admin/users?kind=NURSE',
            ),
            metric(
              '患者账号',
              db.users.filter((u) => u.roles.includes('PATIENT')).length,
              '/admin/users?kind=PATIENT',
            ),
            metric('科室数量', db.departments.length, '/admin/departments'),
            metric(
              '进行中随访',
              db.tasks.filter((t) => !['COMPLETED', 'CANCELLED'].includes(t.status)).length,
              '/admin/supervision',
            ),
            metric('系统异常', telemetry(db).incidents.length, '/admin/monitor'),
          ]
        : []
  const departments =
    admin && permitted('admin.supervise')
      ? db.departments.map((d) => {
          const staff = db.users.filter((u) => u.departmentId === d.id && u.enabled).length
          const ts = db.tasks.filter((t) => t.departmentId === d.id)
          return {
            id: d.id,
            name: d.name,
            staff,
            patients: db.patients.filter((p) => p.departmentId === d.id).length,
            tasks: ts.length,
            unassigned: ts.filter((t) => t.status === 'PENDING_ASSIGNMENT').length,
            pending: ts.filter((t) => t.status === 'PENDING_ACCEPTANCE').length,
            overdue: ts.filter((t) => overdue(db, requireRow(db.rounds, t.roundId))).length,
            review: ts.filter((t) => t.status === 'PENDING_REVIEW').length,
            completed: ts.filter((t) => t.status === 'COMPLETED').length,
          }
        })
      : []
  return {
    metrics,
    todos,
    cases: cases.slice(0, 6),
    rounds: role === 'PATIENT' ? rounds : [],
    appointments: appointments.slice(0, 8),
    feedback: feedback.slice(0, 5),
    departments,
    taskStats: grouped(
      ['PENDING_ASSIGNMENT', 'PENDING_ACCEPTANCE', 'IN_PROGRESS', 'PENDING_REVIEW', 'COMPLETED'],
      (admin ? db.tasks : tasks).map((t) => t.status),
    ),
    caseStats: trend(cases.filter((c) => c.status === 'PUBLISHED')),
    anomalyStats: grouped(
      ['MISSING', 'INSUFFICIENT', 'PLAN_CHANGE', 'NEXT_ROUND', 'DATA_GAP'],
      pending.map((f) => f.kind),
    ),
    trend: trend(admin ? db.jobs : db.logs.filter((l) => l.actorId === me.id && l.category === 'CLINICAL')),
    logs:
      admin && permitted('admin.audit')
        ? db.logs
            .slice(0, 6)
            .map((l) => (['CLINICAL', 'AI'].includes(l.category) ? { ...l, details: '' } : l))
        : [],
    aiEnabled: db.settings.aiEnabled,
  }
}
export const dashboardHandlers: Handlers<
  'assistant' | 'dashboard' | 'todos' | 'notices' | 'read' | 'readAll' | 'logs' | 'monitor'
> = {
  dashboard: overview,
  assistant(ctx) {
    const d = overview(ctx),
      enabled = ctx.db.settings.aiEnabled
    const priorities = d.todos.filter((t) => t.priority === 'HIGH')
    const pairs = enabled
      ? d.feedback.map((feedback) => {
          const external = /外院|其他医院/.test(feedback.content)
          const category = external
            ? '外院检查'
            : /预约|日期|时间/.test(feedback.content)
              ? '预约咨询'
              : '复查咨询'
          return {
            feedback,
            category,
            candidate: external
              ? '核实检查日期与正式报告是否已取得。'
              : '核对现有安排后回复，必要时转交主管医生。',
          }
        })
      : []
    const drafts =
      enabled && ctx.me.permissions.includes('followup.read')
        ? ctx.db.tasks
            .filter((t) => t.ownerId === ctx.me.id && t.status === 'IN_PROGRESS')
            .map((t) => {
              const task = taskView(ctx, t)
              return {
                task,
                reminder:
                  task.patient.name +
                  '，请按计划于 ' +
                  (task.appointment?.date ?? periodText(task.plan.period)) +
                  ' 完成' +
                  task.plan.exam +
                  '复查，并上传完整报告。',
                done:
                  (task.contacted ? '已回访' : '已签收') +
                  (task.appointment ? '，已预约 ' + task.appointment.date : ''),
                remaining: task.needsSupplement
                  ? '跟进补充材料'
                  : task.appointment
                    ? '确认到院及报告提交情况'
                    : '联系患者并协调复查日期',
              }
            })
        : []
    return {
      enabled,
      priorities,
      pairs,
      drafts,
      summary:
        '当前共有 ' +
        d.todos.length +
        ' 项待办，其中 ' +
        priorities.length +
        ' 项需优先跟进。' +
        (priorities.length ? '建议先处理' + priorities[0].kind + '。' : ''),
    }
  },
  todos(ctx, q) {
    return paginate(
      overview(ctx).todos.filter(
        (t) =>
          matches(q, t.title, t.detail) &&
          (!q.kind || t.kind === q.kind) &&
          (!q.status || q.status === t.priority),
      ),
      q,
    )
  },
  notices({ db, me }, q) {
    return paginate(
      db.notices.filter(
        (n) =>
          n.userId === me.id &&
          n.role === me.role &&
          matches(q, n.title, n.content) &&
          filters(q, { ...n, status: n.readAt ? 'READ' : 'UNREAD' }, n.kind),
      ),
      q,
    )
  },
  read({ db, me }, b, id) {
    const n = requireRow(db.notices, id)
    allow(n.userId === me.id && n.role === me.role)
    checkVersion(n, b.expectedVersion)
    n.readAt = now()
    return reference(touch(n))
  },
  readAll({ db, me }) {
    for (const n of db.notices.filter((n) => n.userId === me.id && n.role === me.role && !n.readAt)) {
      n.readAt = now()
      touch(n)
    }
    return { message: '全部消息已读' }
  },
  logs(ctx, q) {
    const { db, me } = ctx,
      admin = me.role === 'ADMIN'
    can(ctx, admin ? 'admin.audit' : 'log.read')
    return paginate(
      db.logs
        .filter(
          (l) =>
            (admin || (l.actorId === me.id && l.role === me.role)) &&
            matches(q, l.action, l.actor, l.resource, l.requestId) &&
            filters(q, l, l.category),
        )
        .map((l) => (admin && ['CLINICAL', 'AI'].includes(l.category) ? { ...l, details: '' } : l)),
      q,
    )
  },
  monitor(ctx) {
    allow(ctx.me.permissions.includes('admin.system.read') || ctx.me.permissions.includes('admin.jobs'))
    advanceJobs(ctx.db)
    return telemetry(ctx.db)
  },
}
