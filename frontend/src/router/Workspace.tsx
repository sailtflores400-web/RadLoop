import { type ReactNode, lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router-dom'
import StaffLayout from '@/layouts/StaffLayout'
import PatientLayout from '@/layouts/PatientLayout'
import { useMe } from '@/stores/session'
import { Exception, Loading } from '@/pages/exception/Exception'
import type { Role } from '@/contracts/base'
import type { Permission } from '@/contracts/access'
import { basePath, routeGranted, toPath } from './navigation'

const Permissions = lazy(() =>
  import('@/pages/admin/Permissions').then((m) => ({ default: m.Permissions })),
)
const SettingsPage = lazy(() => import('@/pages/admin/Settings').then((m) => ({ default: m.SettingsPage })))
const DataManagement = lazy(() =>
  import('@/pages/admin/DataManagement').then((m) => ({ default: m.DataManagement })),
)
const Users = lazy(() => import('@/pages/admin/Users'))
const Departments = lazy(() =>
  import('@/pages/admin/Departments').then((m) => ({ default: m.Departments })),
)
const AdminHome = lazy(() => import('@/pages/admin/Operations').then((m) => ({ default: m.AdminHome })))
const Supervision = lazy(() => import('@/pages/admin/Operations').then((m) => ({ default: m.Supervision })))
const Inference = lazy(() => import('@/pages/admin/Operations').then((m) => ({ default: m.Inference })))
const MonitorPage = lazy(() => import('@/pages/admin/Operations').then((m) => ({ default: m.MonitorPage })))
const Assistant = lazy(() => import('@/pages/nurse/Assistant').then((m) => ({ default: m.Assistant })))
const Patients = lazy(() => import('@/pages/shared/Patients').then((m) => ({ default: m.Patients })))
const PatientDetail = lazy(() =>
  import('@/pages/shared/Patients').then((m) => ({ default: m.PatientDetail })),
)
const Appointments = lazy(() =>
  import('@/pages/nurse/Appointments').then((m) => ({ default: m.Appointments })),
)
const Handovers = lazy(() => import('@/pages/nurse/Handovers').then((m) => ({ default: m.Handovers })))
const Reports = lazy(() => import('@/pages/shared/Reports').then((m) => ({ default: m.Reports })))
const ReportDetail = lazy(() => import('@/pages/shared/Reports').then((m) => ({ default: m.ReportDetail })))
const FeedbackPage = lazy(() => import('@/pages/nurse/Feedback').then((m) => ({ default: m.FeedbackPage })))
const Audit = lazy(() => import('@/pages/doctor/Audit').then((m) => ({ default: m.Audit })))
const FindingPage = lazy(() => import('@/pages/doctor/Audit').then((m) => ({ default: m.FindingPage })))
const PlanForm = lazy(() => import('@/pages/doctor/PlanForm').then((m) => ({ default: m.PlanForm })))
const Rounds = lazy(() => import('@/pages/shared/Followups').then((m) => ({ default: m.Rounds })))
const Tasks = lazy(() => import('@/pages/shared/Followups').then((m) => ({ default: m.Tasks })))
const RoundPage = lazy(() => import('@/pages/shared/RoundDetail').then((m) => ({ default: m.RoundPage })))
const Messages = lazy(() => import('@/pages/shared/AccountPages').then((m) => ({ default: m.Messages })))
const Profile = lazy(() => import('@/pages/shared/AccountPages').then((m) => ({ default: m.Profile })))
const Logs = lazy(() => import('@/pages/shared/AccountPages').then((m) => ({ default: m.Logs })))
const PatientHome = lazy(() => import('@/pages/patient/Home'))
const PatientCases = lazy(() => import('@/pages/patient/Home').then((m) => ({ default: m.PatientCases })))
const PatientCase = lazy(() => import('@/pages/patient/Home').then((m) => ({ default: m.PatientCase })))
const PatientFollowups = lazy(() =>
  import('@/pages/patient/Followups').then((m) => ({ default: m.PatientFollowups })),
)
const PatientRound = lazy(() =>
  import('@/pages/patient/Followups').then((m) => ({ default: m.PatientRound })),
)
const Reschedule = lazy(() => import('@/pages/patient/Followups').then((m) => ({ default: m.Reschedule })))
const PatientFeedback = lazy(() =>
  import('@/pages/patient/Feedback').then((m) => ({ default: m.PatientFeedback })),
)
const UploadReport = lazy(() =>
  import('@/pages/patient/UploadReport').then((m) => ({ default: m.UploadReport })),
)
const CaseEditor = lazy(() => import('@/pages/doctor/CaseEditor').then((m) => ({ default: m.CaseEditor })))
const Cases = lazy(() => import('@/pages/doctor/Cases').then((m) => ({ default: m.Cases })))
const CaseDetail = lazy(() => import('@/pages/doctor/Cases').then((m) => ({ default: m.CaseDetail })))
const DoctorHome = lazy(() => import('@/pages/doctor/Dashboard').then((m) => ({ default: m.DoctorHome })))
const Statistics = lazy(() => import('@/pages/doctor/Dashboard').then((m) => ({ default: m.Statistics })))
const Todos = lazy(() => import('@/pages/doctor/Dashboard').then((m) => ({ default: m.Todos })))
const NurseHome = lazy(() => import('@/pages/nurse/Home'))

type Entry = [string, Permission, ReactNode]
const common: Entry[] = [
  ['messages', 'message.read', <Messages />],
  ['profile', 'profile.read', <Profile />],
]
const staff: Entry[] = [
  ['patients', 'patient.read', <Patients />],
  ['patients/:id', 'patient.read', <PatientDetail />],

  ['reports/:id', 'report.read', <ReportDetail />],

  ['logs', 'log.read', <Logs />],

  ['cases/:id', 'caseSheet.read', <CaseDetail />],
]
const pages: Record<Role, Entry[]> = {
  DOCTOR: [
    ['audit', 'audit.read', <Audit />],
    ['imports', 'report.medicalReview', <DataManagement />],
    ['audit/:id', 'audit.read', <FindingPage />],

    ['followups', 'followup.read', <Rounds />],
    ['followups/new', 'followup.plan', <PlanForm />],
    ['followups/:id', 'followup.read', <RoundPage />],

    ['cases', 'caseSheet.read', <Cases />],
    ['cases/new', 'caseSheet.create', <CaseEditor />],
    ['cases/:id/edit', 'caseSheet.create', <CaseEditor />],
    ['cases/:id/correct', 'caseSheet.correct', <CaseEditor correction />],

    ['', 'home.read', <DoctorHome />],
    ['todos', 'todo.read', <Todos />],
    ['statistics', 'statistics.read', <Statistics />],
    ...staff,
  ],
  NURSE: [
    ['assistant', 'assistant.read', <Assistant />],

    ['appointments', 'appointment.read', <Appointments />],
    ['handovers', 'handover.read', <Handovers />],

    ['reports', 'report.read', <Reports />],
    ['feedback', 'feedback.manage', <FeedbackPage />],

    ['tasks', 'followup.read', <Tasks />],
    ['tasks/:id', 'followup.read', <RoundPage />],

    ['upload', 'report.verifyMaterials', <UploadReport />],

    ['', 'home.read', <NurseHome />],
    ...staff,
  ],
  ADMIN: [
    ['permissions', 'admin.permission.manage', <Permissions />],
    ['settings', 'admin.settings', <SettingsPage />],
    ['data', 'admin.import', <DataManagement />],

    ['users', 'admin.user.manage', <Users />],
    ['departments', 'admin.department.manage', <Departments />],

    ['', 'home.read', <AdminHome />],
    ['supervision', 'admin.supervise', <Supervision />],
    ['monitor', 'admin.system.read', <MonitorPage />],
    ['inference', 'admin.jobs', <Inference />],

    ['logs', 'admin.audit', <Logs />],
  ],
  PATIENT: [
    ['', 'home.read', <PatientHome />],
    ['cases', 'caseSheet.read', <PatientCases />],
    ['cases/:id', 'caseSheet.read', <PatientCase />],
    ['followups', 'followup.read', <PatientFollowups />],
    ['followups/:id', 'followup.read', <PatientRound />],
    ['reschedule/:id', 'patient.self', <Reschedule />],
    ['upload', 'patient.self', <UploadReport />],
    ['feedback', 'patient.self', <PatientFeedback />],
  ],
}
export function Workspace() {
  const me = useMe()
  return (
    <Routes>
      <Route path={basePath(me)} element={me.role === 'PATIENT' ? <PatientLayout /> : <StaffLayout />}>
        {[...common, ...pages[me.role]].map(([path, key, element]) => (
          <Route
            key={path}
            path={path}
            element={
              me.permissions.includes(key) && routeGranted(me, toPath(me, path)) ? (
                <Suspense fallback={<Loading />}>{element}</Suspense>
              ) : (
                <Exception code={403} />
              )
            }
          />
        ))}
        <Route path="*" element={<Exception code={404} />} />
      </Route>
      <Route path="*" element={<Exception code={404} />} />
    </Routes>
  )
}
