import type { Operation } from './api'
import type { Role } from './base'
import type { Permission } from './access'

// Additional permissions that vary with the authenticated identity. The domain service
// still verifies the actual patient, assignment, status, version and evidence.
export const permissionsByRole: Partial<Record<Operation, Partial<Record<Role, Permission[]>>>> = {
  patient: { DOCTOR: ['patient.read'], NURSE: ['patient.read'], PATIENT: ['patient.self'] },
  staff: { DOCTOR: ['followup.read', 'patient.transfer'], NURSE: ['followup.read'] },
  publishForm: { DOCTOR: ['caseSheet.create'] },
  upload: {
    DOCTOR: ['caseSheet.create', 'caseSheet.correct'],
    NURSE: ['report.verifyMaterials'],
    PATIENT: ['patient.self'],
  },
  submitReport: { PATIENT: ['patient.self'], NURSE: ['report.verifyMaterials'] },
  approve: { DOCTOR: ['followup.plan'], NURSE: ['appointment.manage'] },
  reject: { DOCTOR: ['followup.plan'], NURSE: ['appointment.manage'] },
  feedback: { DOCTOR: ['feedback.manage'], NURSE: ['feedback.manage'], PATIENT: ['patient.self'] },
  logs: { ADMIN: ['admin.audit'], DOCTOR: ['log.read'], NURSE: ['log.read'] },
  monitor: { ADMIN: ['admin.system.read', 'admin.jobs'] },
  jobs: { DOCTOR: ['audit.read'], ADMIN: ['admin.jobs'] },
  retryJob: { DOCTOR: ['audit.create'], ADMIN: ['admin.jobs'] },
}

// Patient self-service pages and their commands require the same read permissions.
// All entries apply together. Even the owner of a binding can lose a page grant.
export const patientSections: Partial<Record<string, Permission[]>> = {
  cases: ['caseSheet.read'],
  followups: ['followup.read'],
  reschedule: ['followup.read', 'appointment.read'],
  upload: ['followup.read', 'report.read'],
  feedback: ['followup.read'],
}
export const patientCommands: Partial<Record<Operation, Permission[]>> = {
  acknowledge: patientSections.cases,
  reschedule: patientSections.reschedule,
  cancelChange: patientSections.reschedule,
  upload: patientSections.upload,
  submitReport: patientSections.upload,
  feedback: patientSections.feedback,
  addFeedback: patientSections.feedback,
}
export const conditions: Partial<Record<Operation, string>> = {
  transferDoctor: '限具备患者所在科室管理授权的医生。新主管须为本科室在职医生。旧责任截至新责任生效时间。',
  publish: '仅草稿可发布。核对关联文档版本，生成发布记录与待接收回执。此命令不建立任务。',
  publishForm: '一次保存和发布。修改已有草稿时携带病例单编号和原版本号。',
  correct: '原发布记录标为已替代。保留旧回执，新版本需重新确认。',
  withdraw: '限已发布记录。撤回后不再向患者展示。',
  acknowledge: '限本人绑定档案且发布记录仍为当前版本。已接收的版本不可重复确认。',
  correctReport: '新增文档版本，旧证据失效。若原报告已用于结案，暂停原结果并要求重新核对。',
  createPlan:
    '同一目标限一个未结束的新轮次。处置独立文档的漏登事项时需同时提交 findingId 与其 expectedVersion。',
  amendPlan: '限未结束轮次。替代原有效计划并保留旧计划和任务，重新判定待审批改期的范围。',
  register:
    'expectedVersion 指轮次版本。计划须为当前有效版本，已有任务不可重复登记。自动关联同轮次的匹配预约。核查登记需同时提交 findingId 与 findingVersion。',
  assign: '任务尚未签收。接收人须为同科室在职护士，签收前由值守队列负责。',
  accept: '仅当前获分派护士可签收。签收后生效责任关系及有效期。',
  remindDuty: '仅值守科室的未签收任务。催办不改变任务责任人。',
  handover: '仅执行中任务的责任护士可申请，接收前责任不变。',
  acceptHandover: '仅指定接收护士。原责任区间与新责任区间以同一时间为边界。',
  rejectHandover: '仅交接接收人可拒绝待处理申请。原责任不变。',
  cancelHandover: '仅发起人可撤销待处理申请。原责任不变。',
  book: '仅责任护士。预约日期必须在有效计划内，同轮次只能有一个有效预约。',
  link: '仅责任护士。复用同一轮次和检查项目的已有有效预约。',
  reschedule: '限本人已关联执行中任务的有效预约。申请不改变原预约及医疗计划。',
  coordinate: '仅责任护士。计划外改期提交医生审核。',
  approve: '计划内由责任护士批准。计划外由医生审核已协调申请，同轮次原子更新计划版本和预约。',
  reject: '责任护士处理待协调申请，医生处理已提交审批的计划外申请。',
  submitReport:
    '限绑定患者或责任护士。附件须属当前账号，签发时间可空，已知时不得早于检查日期。补充时须引用同轮次指定的当前报告版本，即使原文尚未发布。',
  verify: '责任护士确认身份和材料匹配，材料核验独立于医疗审核。',
  submitReview: '仅责任护士。提交全部当前有效的已核验版本。待补证、交接或改期未结束时禁止提交。',
  linkEvidence: '限同一档案下另一目标的最新核验报告。关联须给出人工依据，各轮次分别审核。',
  complete:
    'expectedVersion 指轮次版本，evidenceIds 为全部当前有效复查材料的报告版本 ID。待医生审核、计划有效且已核实原目标时方可发布结果。下一轮独立审核。',
  confirmTarget: '仅待医生审核阶段。人工确认对象与当前全部报告版本的关系并记录依据。',
  next: '采纳下一轮建议需已完成本轮、证据仍有效并同时具备计划与登记权限。新轮次和任务一次创建。',
  createJob: '指定患者时须提供 patientId。只排队并固定文档版本，不改变正式计划、任务或结案结果。',
  retryJob: '限失败或部分失败任务。引用原版本重试并保留来源。对管理员只展示技术摘要。',
  download: '临时附件限当前上传人。引用后的附件按关联医疗记录重新核实数据范围与阅读权限。',
  discardFile: '仅本人尚未关联任何文档版本的临时附件可移除。',
  upload: '仅接收一个 file 字段。接受 PNG、JPEG、PDF、TXT，服从系统配置上限，最高 20 MB。',
  import:
    '按行校验并保留失败行。报告和会诊以 number、code、exam、date、content 导入，签发时间 signedAt 可空。会诊 confirmed 仅在 true 时视为正式确认。预约须有 number、roundId、date，台账须有 number、roundId。',
}
