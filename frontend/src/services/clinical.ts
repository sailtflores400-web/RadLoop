import { at, call } from '@/api/http'
import type { Output } from '@/contracts/api'
import { collectOptions } from './pages'
const documents = call('documents')
const reports = call('reports')
const rounds = call('rounds')
const tasks = call('tasks')
const targets = call('targets')
export const caseSheetService = {
  list: call('cases'),
  getById: at('case'),
  create: call('createCase'),
  update: at('updateCase'),
  deleteDraft: at('deleteCase'),
  publish: at('publish'),
  publishForm: call('publishForm'),
  withdraw: at('withdraw'),
  correct: at('correct'),
  getVersions: at('versions'),
  preview: at('preview'),
  acknowledge: at('acknowledge'),
}
export const documentService = {
  list: documents,
  forPatient: (patientId: string) => collectOptions((p) => documents({ ...p, patientId })),
  getVersions: at('documentVersions'),
  correct: at('correctReport'),
}
export const reportService = {
  list: reports,
  verifiedForPatient: (patientId: string) =>
    collectOptions((p) => reports({ ...p, patientId, status: 'VERIFIED' })),
  getById: at('report'),
  submit: call('submitReport'),
  linkEvidence: at('linkEvidence'),
  verify: at('verify'),
  requestSupplement: at('returnReport'),
  getSamples: call('samples'),
}
export const followupTargetService = {
  list: targets,
  forPatient: (patientId: string) => collectOptions((p) => targets({ ...p, patientId })),
  create: call('createTarget'),
}
export const followupPlanService = {
  list: rounds,
  openForPatient: (patientId: string) => collectOptions((p) => rounds({ ...p, patientId, status: 'OPEN' })),
  uploadOptions: () => collectOptions((p) => rounds({ ...p, status: 'OPEN', kind: 'IN_PROGRESS' })),
  feedbackOptions: () => collectOptions((p) => rounds(p)),
  getById: at('round'),
  create: call('createPlan'),
  amend: at('amendPlan'),
  recommendations: call('recommendations'),
}
export const followupTaskService = {
  list: tasks,
  activeOptions: () => collectOptions((p) => tasks({ ...p, status: 'IN_PROGRESS' })),
  listDuty: call('duty'),
  remindDuty: at('remindDuty'),
  getById: at('task'),
  register: call('register'),
  assign: at('assign'),
  accept: at('accept'),
  submitForReview: at('submitReview'),
}
const listAppointments = call('appointments')
type Booking = Output<'appointments'>['items'][number]
async function listCalendar(range: { from: string; to: string }): Promise<Booking[]> {
  const bookings = await collectOptions((p) => listAppointments({ ...p, ...range, status: 'BOOKED' }))
  return bookings.items
}
export const appointmentService = {
  list: listAppointments,
  listCalendar,
  book: call('book'),
  link: at('link'),
  cancel: at('cancelBooking'),
  listChanges: call('changes'),
  reschedule: call('reschedule'),
  coordinate: at('coordinate'),
  approve: at('approve'),
  reject: at('reject'),
  cancelChange: at('cancelChange'),
}
export const contactService = { list: call('contacts'), create: call('contact') }
export const feedbackService = {
  list: call('feedback'),
  create: call('addFeedback'),
  reply: at('reply'),
  escalate: at('escalate'),
}
export const handoverService = {
  list: call('handovers'),
  create: call('handover'),
  accept: at('acceptHandover'),
  reject: at('rejectHandover'),
  cancel: at('cancelHandover'),
}
export const fileService = { upload: call('upload'), discard: at('discardFile'), download: at('download') }
