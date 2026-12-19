import type { ReactNode } from 'react'
import {
  IconDashboard,
  IconUserGroup,
  IconFile,
  IconSchedule,
  IconScan,
  IconList,
  IconHistory,
  IconCalendar,
  IconMessage,
  IconFolder,
  IconRobot,
  IconSwap,
  IconBranch,
  IconSafe,
  IconStorage,
  IconDesktop,
  IconSettings,
  IconHome,
  IconUser,
  IconCommon,
  IconMindMapping,
  IconExperiment,
} from '@arco-design/web-react/icon'
import type { Permission, Me } from '@/contracts/access'
import type { Role } from '@/contracts/base'
import { patientSections } from '@/contracts/rules'
export type Nav = { key: string; label: string; icon: ReactNode; permission: Permission }
const nav = (key: string, label: string, icon: ReactNode, permission: Permission): Nav => ({
  key,
  label,
  icon,
  permission,
})
const home = nav('', '工作台首页', <IconDashboard />, 'home.read')
const patients = nav('patients', '患者管理', <IconUserGroup />, 'patient.read')
const logs = nav('logs', '操作记录', <IconHistory />, 'log.read')
export const menus: Record<Role, Nav[]> = {
  DOCTOR: [
    home,
    patients,
    nav('cases', '病例单管理', <IconFile />, 'caseSheet.read'),
    nav('followups', '随访管理', <IconSchedule />, 'followup.read'),
    nav('audit', 'AI 智能核查', <IconScan />, 'audit.read'),
    nav('todos', '待办事项', <IconList />, 'todo.read'),
    nav('statistics', '数据统计', <IconCommon />, 'statistics.read'),
    logs,
  ],
  NURSE: [
    home,
    patients,
    nav('tasks', '随访任务', <IconSchedule />, 'followup.read'),
    nav('appointments', '预约管理', <IconCalendar />, 'appointment.read'),
    nav('feedback', '患者反馈', <IconMessage />, 'feedback.manage'),
    nav('reports', '报告管理', <IconFolder />, 'report.read'),
    nav('assistant', 'AI 智能助手', <IconRobot />, 'assistant.read'),
    nav('handovers', '任务交接', <IconSwap />, 'handover.read'),
    logs,
  ],
  ADMIN: [
    { ...home, label: '管理首页' },
    nav('users', '用户管理', <IconUserGroup />, 'admin.user.manage'),
    nav('departments', '科室管理', <IconBranch />, 'admin.department.manage'),
    nav('permissions', '角色权限', <IconSafe />, 'admin.permission.manage'),
    nav('supervision', '业务监管', <IconMindMapping />, 'admin.supervise'),
    nav('data', '数据管理', <IconStorage />, 'admin.import'),
    nav('inference', 'AI 推理中心', <IconExperiment />, 'admin.jobs'),
    nav('monitor', '系统监控', <IconDesktop />, 'admin.system.read'),
    nav('logs', '审计日志', <IconHistory />, 'admin.audit'),
    nav('settings', '系统设置', <IconSettings />, 'admin.settings'),
  ],
  PATIENT: [
    nav('', '首页', <IconHome />, 'home.read'),
    nav('followups', '随访', <IconSchedule />, 'followup.read'),
    nav('messages', '消息', <IconMessage />, 'message.read'),
    nav('profile', '我的', <IconUser />, 'profile.read'),
  ],
}
export function menuFor(me: Me) {
  return menus[me.role].filter((n) => me.permissions.includes(n.permission))
}
export function routeGranted(me: Me, to: string) {
  const [role, section] = to.split(/[?#]/)[0].split('/').slice(1)
  if (role !== me.role.toLowerCase()) return false
  if (me.role === 'PATIENT' && patientSections[section]?.some((p) => !me.permissions.includes(p)))
    return false
  const target = menus[me.role].find((n) => n.key === section)
  return !target || me.permissions.includes(target.permission)
}
export const reportPlanPath = (reportId: string, versionId: string) =>
  '/doctor/followups/new?reportId=' + reportId + '&versionId=' + versionId
export const basePath = (me: Me) => '/' + me.role.toLowerCase()
export const toPath = (me: Me, key: string) => basePath(me) + (key ? '/' + key : '')
