import { call, at } from '@/api/http'
export const auditService = {
  getOverview: call('auditSummary'),
  createJob: call('createJob'),
  getJob: at('job'),
  listJobs: call('jobs'),
  listFindings: call('findings'),
  getFindingById: at('finding'),
  getEvidence: at('evidence'),
  dismissFinding: at('dismiss'),
  retryJob: at('retryJob'),
}
export const reviewService = {
  confirmRecommendation: at('confirm'),
  correctRecommendation: at('correctRecommendation'),
  requestSupplement: at('supplement'),
  confirmRoundCompletion: at('complete'),
  reviewNextRound: at('next'),
  confirmTarget: at('confirmTarget'),
}
export const notificationService = { list: call('notices'), markRead: at('read'), readAll: call('readAll') }
export const dashboardService = {
  getAssistant: call('assistant'),
  getOverview: call('dashboard'),
  getDoctorOverview: call('dashboard'),
  todos: call('todos'),
}
export const systemService = {
  getMonitor: call('monitor'),
  getSettings: call('settings'),
  update: call('updateSettings'),
  listBatches: call('imports'),
  import: call('import'),
  retry: at('retryImport'),
  reset: call('reset'),
}
export const auditLogService = { list: call('logs') }
