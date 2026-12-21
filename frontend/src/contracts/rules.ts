import type { HttpOperation as Operation } from './phase2'
import type { Role } from './base'
import type { Permission } from './access'

// Additional permissions that vary with the authenticated identity. The domain service
// still verifies the actual patient, assignment, status, version and evidence.
export const permissionsByRole: Partial<Record<Operation, Partial<Record<Role, Permission[]>>>> = {
  todos: { DOCTOR: ['todo.read'] },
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
  chooseBooking: { DOCTOR: ['appointment.read'] },
  reject: { DOCTOR: ['followup.plan'], NURSE: ['appointment.manage'] },
  feedback: { DOCTOR: ['feedback.manage'], NURSE: ['feedback.manage'], PATIENT: ['patient.self'] },
  logs: { ADMIN: ['admin.audit'], DOCTOR: ['log.read'], NURSE: ['log.read'] },
  monitor: { ADMIN: ['admin.system.read', 'admin.jobs'] },
  imports: { DOCTOR: ['report.medicalReview'], ADMIN: ['admin.import'] },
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
  acknowledgePlan: patientSections.followups,
  reschedule: patientSections.reschedule,
  cancelChange: patientSections.reschedule,
  upload: patientSections.upload,
  submitReport: patientSections.upload,
  feedback: patientSections.feedback,
  addFeedback: patientSections.feedback,
}
export const conditions: Partial<Record<Operation, string>> = {
  createPatient: '当前授权科室内主动建档，建档人为首任主管。档案号独立唯一，不按姓名、电话查找或合并。',
  issueBinding: '仅隔离演练，主管医生对当前档案核验联系方式后签发，10 分钟内限用一次。重领使旧凭据失效。',
  revokeBinding: '主管可撤销待用凭据或解除已核验绑定。解绑立即撤销患者现有会话。',
  unbind: '仅当前账号解除本人绑定，保留病例和回执。',
  takeCase: '仅本科室协调人可从无主管队列指定有完整办理能力的医生。签署不自动取得主管权限。',
  signReport: '仅主管按已有档案接收，不依赖计划。引用会诊的原件须同一档案、当前版本且签发不晚于会诊。',
  recordLedger:
    '按一个目标登记具体来源、起止、覆盖状态，核实人和时点由服务端固定。未明确覆盖时不判断漏登。',
  externalBooking: '同一档案与目标的外部预约可以先于轮次存在，不据此结案或自动创建任务。',
  round:
    '仅具备计划办理与预约读取权限的当前主管可传 includeBookingChoices=1。按本轮目标、有效期间和忽略空白的完整检查项目返回未关联预约摘要。提交选择时重新核对。',
  recordBookingReceipt: '仅隔离演示。主管核实已关闭轮次的外院或患者回执。不得代院方取消，不得恢复任务。',
  chooseBooking: '主管核对并指定当前轮次、检查项目、时间范围内的预约，保留选择理由。',
  draftPlan: '同目标仅一个未关闭轮次。草稿对患者不可见，不能登记。',
  discardDraft: '仅未确认草稿，废弃保留历史。',
  publishPlan: '限主管。须有医生确认的有效计划、当前执行任务与明确承办或值守。',
  withdrawPlan: '停止该发布版本公开，保留执行任务和外部预约事实。重新发布生成独立回执。',
  cancelRound: '明确反馈、预约、交接和材料处置并保留历史。不得自动宣称外部预约已取消。',
  acknowledgePlan: '限绑定患者和仍在公开的精确发布版本。',
  decline: '仅未签收的指定护士可退回。重派权限归协调人。',
  reassign: '限获授权科室协调人，仅可明确指派给同科室具备实际办理权限的有效护士。',
  examined: '由已签收责任护士登记，不证明已取得报告或已评价目标。',
  confirmAndRegister:
    '医生核对输入版本和台账后确认方案、登记任务、可选发布。分别校验权限并记录事实，任一步失败整体回滚。',
  reviewCorrection: '已结案更正须经主管医生复核全部依据及轮次版本，不能自动撤销旧决定。',
  rerun:
    '仅主管可发起显式重跑，保留原结果和重跑理由。同输入、目标轮次和配置有在途请求时不可重复发起。显式切换配置仅限等待提取或提取租约已过期，原尝试和候选保留。已保存候选仅需本地核对。',
  transferDoctor: '限具备患者所在科室管理授权的医生。新主管须为本科室在职医生。旧责任截至新责任生效时间。',
  publish: '仅草稿可发布。按顺序核对每一份关联文档及版本，生成发布记录与待接收回执。此命令不建立任务。',
  publishForm: '一次保存和发布。修改已有草稿时携带病例单编号和原版本号。',
  correct: '原发布记录标为已替代。保留旧回执，新版本需重新确认。',
  withdraw: '限已发布记录。撤回后不再向患者展示。',
  acknowledge: '限本人绑定档案且发布记录仍为当前版本。已接收的版本不可重复确认。',
  correctReport: '新增文档版本，旧证据失效。若相关语句已用于结案，标记复核并保留历史决定。',
  report:
    '仅主管医生可传 includeReview=1。返回会诊或补充件引用的原件版次。按核查、随访读取权限分别返回当前原件或会诊的最新提取结果、本版直接关联的计划轮次。不会重跑模型。',
  createPlan:
    '同一目标限一个未结束的新轮次。关联病例单须提交同档案当前公开的 caseVersionId，明确目标时必须一致。处置独立文档的漏登事项时需同时提交 findingId 与其 expectedVersion。可用 comment 记录内部核实依据，发布后患者仅见计划中的复查要求。',
  amendPlan: '限未结束轮次。替代原有效计划并保留旧计划和任务，重新判定待审批改期的范围。',
  register:
    'expectedVersion 指轮次版本。计划须为当前有效版本，已有任务不可重复登记。自动关联同轮次的匹配预约。核查登记需同时提交 findingId 与 findingVersion。',
  assign:
    '主管发起首次指派，重派和拒收退回后须由明确授权的协调人办理。接收人须为同科室在职护士，签收前由值守队列负责。',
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
  addFeedback:
    '普通咨询不拦截结案。登记争议按检查、报告版本、任务关联或目标区分，REPORT 须指定当前可见的本轮版本。',
  reply:
    '普通回复仍需跟进。明确 resolve 才解决，依据争议须有医疗审核权限的当前主管核实。普通留言可指定争议范围，不能降级或改挂已有争议。',
  escalate: '仅在办责任护士可转交。转交说明不公开，可明确普通留言涉及的依据范围。',
  submitReview: '仅责任护士。提交全部当前有效的已核验版本。待补证、交接或改期未结束时禁止提交。',
  linkEvidence: '限同一档案下另一目标的最新核验报告。关联须给出人工依据，各轮次分别审核。',
  complete:
    'expectedVersion 指轮次版本，evidenceIds 为全部当前有效复查材料的报告版本 ID。待医生审核、计划有效、已核实原目标且相关依据无未决争议时方可发布结果。下一轮独立审核。',
  confirmTarget:
    '待医生审核时逐份核实有效版本。按 Unicode 码点选择完整原句，校验同一目标、版本和对照依据。补充件只改他处或仅新增建议时，可用 preserved 明确引用已核验的直接父版评价，同时引用补充范围。明确未评价、撤回或结论不明需补证。',
  next: '独立审核下一轮。重跑冲突、原件更正或对照变动的待审建议失效。只审核时即使迟至结案后收到也不登记。仅在显式提供 registration.roundVersion 并复核结案、依据、计划及登记权限后原子创建新轮次和任务。',
  createJob: '指定患者时须提供 patientId。只排队并固定文档版本，不改变正式计划、任务或结案结果。',
  retryJob: '限失败或部分失败任务。引用原版本重试并保留来源。对管理员只展示技术摘要。',
  download: '临时附件限当前上传人。引用后的附件按关联医疗记录重新核实数据范围与阅读权限。',
  discardFile: '仅本人尚未关联任何文档版本的临时附件可移除。',
  upload: '仅接收一个 file 字段。隔离 HTTP 仅收 UTF-8 TXT，服从系统配置上限，最高 20 MB。',
  import:
    '按行校验并保留失败行。报告和会诊以 number、code、exam、date、content 导入，签发时间 signedAt 可空。会诊 confirmed 仅在 true 时视为正式确认。会诊引用必须同时给出同档案 parentCode 和当前 parentVersion。预约使用 roundId 或本档案的 targetIdentifier、code、exam。台账须有 number、roundId。任务登记须有登记权限，导入行不能证明完整覆盖。',
}
