# 数据关系、状态及事务

当前主线使用迁移 `0010`，历史 v4.0.0 对应 `0009`。同目标轮次、计划差异、原件引用、责任变化和最近核实是否仍然有效，都从现有事实按授权计算。历史决定保留原引用，完成前重验当前材料和目标集合。见[证据与复验](phase4-followup.md)。

## 逻辑 ER 图

箭头表达业务联系，含可空外键与版本快照。实际字段及约束以 [ORM](../backend/models) 和[迁移](../backend/migrations/versions)为准。图中略去审计和部分操作人连线，39 张表是本次实现的数量，后续按实际业务演进。

```mermaid
erDiagram
  department ||--o{ account : staff
  account ||--o{ login_session : sessions
  account o|--o{ binding : consumes
  patient ||--o{ binding : history
  patient ||--o{ responsibility : intervals
  patient ||--o{ case_sheet : sheets
  case_sheet ||--|{ case_version : versions
  patient ||--o{ examination : exams
  examination ||--o{ report : reports
  report ||--|{ report_version : versions
  report_version o|--o{ report_version : parent
  patient ||--o{ target : targets
  target ||--o{ ledger_coverage : verification
  target ||--o{ followup_round : rounds
  followup_round ||--o{ evidence_link : uses
  report_version ||--o{ evidence_link : cited
  followup_round ||--|{ plan_version : plans
  report_version o|--o{ plan_version : source
  case_version o|--o{ plan_version : basis
  plan_version ||--o{ execution_task : execution
  target ||--o{ appointment : bookings
  followup_round o|--o{ appointment : association
  appointment o|--o| execution_task : matched
  execution_task ||--o{ handover : requests
  execution_task ||--o{ reschedule : changes
  execution_task ||--o{ activity : events
  plan_version o|--o{ publication : arrangements
  case_version o|--o{ publication : releases
  publication ||--o| receipt : acknowledgement
  patient ||--o{ inference_job : checks
  inference_job ||--o{ job_attempt : attempts
  inference_job ||--o| candidate_set : result
  candidate_set ||--o{ issue_support : supplies
  review_issue ||--o{ issue_support : supports
  followup_round o|--o{ review_issue : concerns
  followup_round o|--o{ clinical_decision : decisions
  followup_round ||--o{ recommendation : proposals
```

## 从业务事件追到依据

1. **先注册或先建档**。账号承载身份和会话，档案承载医疗关系。凭据未消费时还没有用户外键，绑定历史多条，当前有效关系对双方各自唯一。医生看 `patient.doctor_id`，护士看任务 `owner_id`，责任区间保留交接历史。签发人、拟分派人和当前负责人含义各异。
2. **独立原件**。一份档案允许多张病例单和多次检查。病例单的 `case_version.data` 封存引用和患者意见，原始报告可以早于病例单和计划。更正同一文档沿 `previous_version_id`，会诊或补充针对特定原件用 `parent_id`。同一检查可有多份报告，`evidence_link` 允许同一报告版支持不同轮次，医生按目标分别确认。原件的目标引用数组及快照由服务核对，不能假设它们都是外键。
3. **明确定位**。同一部位不同病灶分目标。稳定标识加定位说明可跨轮次使用。轮次表示一次跟进，计划表示当时的正式要求，调整沿 `previous_id` 留存。`followup_round.case_id` 提供导航，`plan_version.case_version_id` 和 `source_version_id` 分别指当时的病例版和报告版。轮次详情的材料列表按报告所属轮次或有效关联筛选，不能只凭列表空判断计划依据丢失。
4. **执行和公开**。检查计划可生效但尚无任务或发布。任务承载执行目的、分派和检查。预约记录时间地点，允许先建，也允许无预约登记任务。变更公开内容保留原发布和旧回执，只有当前版本可以新回执。病例和计划共用 publication 的互斥引用检查，回执按发布版去重。
5. **判断与追溯**。候选的请求内文档编号经 `inference_job.mapping` 还原到具体版本。`issue_support` 汇聚有效依据，`review_issue.basis` 留核对时的计划、来源和冲突信息。医疗决定的 `snapshot` 与 `evidence_ids` 按动作冻结依据。检查事实、材料核验、人工确认目标和本轮完成分开。`recommendation.next_round_id` 仅在独立登记后指向下一轮，审批下轮不改写上轮结论。

## 事务和并发检查路径

- 取当前版时区分业务版号和单行乐观锁。病例单及报告在各自父对象内按不可变的 `version` 取最新版，`created_at` 只记录时间。计划用 `previous_id` 连接前版，已被替代的行不能再成为当前计划，行上的 `version` 仅表示该行修改次数。单条和批量查询共用 [core](../backend/services/core.py) 的排序。患者、护士读取病例及附件时还须有与当前版一致的有效发布。历史错版发布不自动改写，由主管核实后更正或撤回。见 [scope](../backend/services/scope.py)、[病例单服务](../backend/services/cases.py) 和[模拟时钟回拨测试](../backend/tests/test_version_order.py)。

- [分派](../backend/services/dispatch.py)对授权变化和资源命令使用 PostgreSQL 事务级 advisory lock，按需锁定档案及命令范围。读写按当前主体和角色授权，不能用提交人自报的部门或责任替代。旧记录和原文校验分别见 [plans](../backend/services/plans.py)、[reviews](../backend/services/reviews.py)。抢签、重复登记、重复完成要核对事务回滚和数据库唯一约束。
- [责任变更](../backend/services/responsibility.py)在同一事务关闭旧责任、安排接管和撤销失效凭据。执行任务按轮次加目的去重，推理按语义、输入版本及配置去重，待办按档案、对象和问题签名去重，不能用一个通用 ID 覆盖这三层。
- [Worker](../backend/worker.py)领取使用 `FOR UPDATE SKIP LOCKED` 与租约令牌。推理外调不持有数据库事务，结果落库前重验租约、版本和映射。`candidate_set` 和转入核对在同一事务，核对失败不重复提取。看 `job_attempt.stage`、等待时间、耗时及错误。索引 `claim_ready` 对应状态、可领取时间和租约。业务变化复用候选，改原文或对照则保留旧快照并重新提取。

- 同轮补交须重查当前责任、任务版本、指定原件和所属检查。报告与任务的检查标识不一致时拒绝补交。反馈沿用任务活动和审计记录，不改变检查或既有决定。
- [附件服务](../backend/services/files.py)按序锁定拟使用的附件，并批量核对病例版本 `data.fileIds` 与报告版本 `file_ids` 的历史引用。即使附件侧关联为空，也要拦截已被任一版本引用的暂存件重用或移除。页面取消选择不调用删除接口。没有按时间清理的任务。

## 反馈、送审和公开署名

- [迁移 0010](../backend/migrations/versions/0010_review_context.py) 只在 activity 增加两个可空字段。反馈的 `dispute` 区分 EXAM、REPORT、TASK、TARGET，分别沿任务的检查标识、已有 `report_version_id`、任务和目标轮次核对。普通留言为空。旧版登记表的固定类别和日期可还原检查或任务范围，不从自由文字还原报告版次，也不批量改动既有决定。旧版已回复记录没有明确解决事实，仍可继续办理。
- `POST /feedback` 接受可选范围，报告须带可见且属于本轮的 `reportVersionId`。回复或转交可为普通留言标识范围。普通回复保留 REPLIED 或 ESCALATED 的跟进责任。明确办理用 `POST /feedback/{id}/replies` 加 `resolve: true`，复验版本和权限后写 RESOLVED。办理人、内容和时间保留在回复和审计中。任务取消仍走原有反馈处置，不能替共用依据消除争议。
- [争议核对](../backend/services/disputes.py) 使用当前有效材料和实际引用。结案后按完成与后续复核快照查找受影响的决定，关联原反馈的 review_issue 与报告更正共用复核入口。单一证据版的争议也可复核，提交版次须与待办完全相同。公开结果按决定中的轮次版序、目标和结论核对签署人及时间。新决定冻结姓名，旧决定只沿签署账号查找，缺少可靠依据时留空。
- 护士每次递交写一条 REVIEW_SUBMISSION，沿用活动的提交人、时间和内容，`submission` 冻结姓名、任务版次和送审版号集合。按任务版本取当次提交，不从普通回访、患者反馈或日志接口泄露。升级前未保存对应版号集合的旧说明不能可靠还原，保留审计原记录。
- 在隔离备份副本上执行 `python -m alembic upgrade head` 和 `python -m alembic check`，使用对应版本的服务、Worker 及构建。回退会丢失新增信息，旧服务不识别新活动，恢复旧版时使用升级前备份。见[迁移测试](../backend/tests/test_migrations.py)。

## 业务对象与实际表映射

下面各表名对应 [SQLAlchemy 映射](../backend/models) 及 [Alembic 迁移](../backend/migrations/versions)。共 39 张业务表，行标识和版本独立。一个对象可有多个时间事实，保留历史，不按页面或状态分库。括号内的操作名可在 [HTTP 契约](../frontend/src/contracts/phase2.ts) 及 [OpenAPI](../frontend/contracts/openapi.yaml) 搜索。真实请求前缀为 /api/v1。

|业务与权威来源|实体、关系和并发保护|入口、后续责任、测试|
|---|---|---|
|身份、授权与档案|department、account、policy、login_session、challenge、patient、binding。档案号唯一，账号和档案的当前绑定分别唯一。账号与档案可以各自先存在。科室、启用状态、当前角色权限及责任每次计算。|管理员配置，主管建档和签发，患者自助核验与解绑。auth、admin、archive、responsibility → createPatient / issueBinding / bind / unbind / transferDoctor。test_identity、test_rosters、test_guards|
|版本、材料和病例单|case_sheet / case_version、examination、report / report_version、evidence_link、attachment。报告按档案与文档编号去重，文档内版次唯一。父文档版本与自身前版分开。一个检查可关联多份报告，版本和轮次间的核实关系单独记录。UTF-8 .txt 私有字节按当前资源授权下载，默认上限 5 MiB，可配置至 20 MiB。|医生独立签发 signReport 或导入，护士核对患者提交，医生关联 linkEvidence。cases、documents、files、materials、corrections → 病例单、报告详情、材料核对。test_records、test_imports、test_target_integrity|
|目标、轮次、安排与披露|target、followup_round、plan_version。目标有单独的标识和定位，每目标最多一个 OPEN 轮次，目标内序号唯一，轮内至多一份 ACTIVE 计划。计划引用的病例单版本与当前页面导航关联分别保留。publication / receipt 同时适用于病例单或计划，互斥引用。每个对象至多一个当前发布，每个发布最多一份回执。|主管 draftPlan / confirmDraft / amendPlan / publishPlan / withdrawPlan / cancelRound，患者 acknowledgePlan。随访管理与患者详情。test_plans、test_lifecycle|
|执行与来源|appointment、execution_task、responsibility、handover、reschedule、activity、ledger_coverage、import_batch。独立预约允许尚未归轮。每个轮次及执行目的至多一个未终止任务。医生责任按档案、护士责任按任务保留起止区间。每任务一个待接交接、一个开放补证，每预约一个在办改期。联系、反馈和补证以主题及回复保存。|主管 register / assign，护士 accept / decline、交接与 approve，患者 reschedule、addFeedback、submitReport。主管 recordLedger，受权医生按行导入并处理失败行。tasks、coordination、imports、external_receipt。test_manual、test_access、test_booking_outcome|
|推理与审核|inference_job、job_attempt、candidate_set、review_issue、issue_support、worker_heartbeat。请求键绑定任务语义、实际输入、文档版次、配置和显式重跑上下文。每个请求至多一份有效结果。待审问题签名按档案、目标或尚未关联的报告事实及具体问题计算，多份候选可共同支撑一项。|报告事务入队或医生 createJob / rerun → Worker → reconciliation、assessment → 医生待办和原文核查。管理员只看技术概况。test_inference、test_pending、test_worker_recovery、test_handoff|
|医疗判断|clinical_decision、recommendation。一次决定保留操作者、理由、原候选、证据版本与当时事实快照。每轮至多一次正式完成。下一轮建议同轮同来源版只保留一条未失效记录。|主管 confirmAndRegister / confirmTarget / complete / next / reviewCorrection。plans、reviews、proposals、evidence。test_followup、test_attribution、test_proposals、test_reconciliation|
|运行与追溯|settings、command_receipt、audit、notice。命令按操作者、角色、操作、路径对象和幂等键建摘要，指纹覆盖提交数据和文件。回放前重验当前可见性。一次性验证码、口令和登录令牌不进回放缓存。审计和责任变动同事务，消息按发布版或承办关系回收。|管理员维护 settings、查看 monitor、logs，个人读取 notices。dispatch、core、operations、dashboard。test_commands、test_surface、test_transport、test_workbench|

- 事务内以授权变动锁、档案锁、命令锁及必要行锁串行化冲突写入，配合外键、条件唯一索引和 expectedVersion。组合确认、登记、分派、发布可在一个事务中保存多条独立事实。只允许移除无引用临时附件，废弃和撤回保留版本。401 要重新登录，403 清除无权资料，404 资源失效，409 涉及冲突时刷新并重新核实，422 修正输入，429 等待限流解除，503 明确不可用。认证使用 Argon2id、服务端会话失效和限次挑战，浏览器按标签页保存令牌，失权或换号丢弃旧响应。
- 账号创建、重置与改密、联系方式和绑定命令使用 Argon2id 加盐保存请求指纹。同键异载荷返回 409 IDEMPOTENCY_CONFLICT。签发绑定码只存空回执，若签发已提交但响应丢失，同键重试返回 409 ONE_TIME_RESPONSE，不再签发或回显。主管刷新后可明确重领。患者绑定的成功回执仅在原绑定仍有效时可重放，解绑后重新绑定同一档案也不能复用。公共验证码挑战、登录和会话轮换沿用限次、一次消费或旧会话失效规则，不保留可回放的秘密。
- 草稿 PENDING_REVIEW → ACTIVE，变更保留 SUPERSEDED 前版，已公开安排发生实质变化要重新发布和回执。任务 PENDING_ASSIGNMENT → PENDING_ACCEPTANCE → IN_PROGRESS → PENDING_REVIEW → COMPLETED。拒收回队列，交接等待不改变 owner，补证回 IN_PROGRESS。撤回只停止当前公开。取消前逐项提交预约、材料、交接及反馈处置。院外回函未核实时保留 BOOKED，已结案的待核对交当前主管，登记书面回执不会复活任务。下一轮可提前批准或驳回，批准与登记是两次独立决定。完成后关键更正仅触发针对性复核。
- 主管在档案页或数据管理导入 REPORT、CONSULT、APPOINTMENT、LEDGER。使用档案编号和档案内目标标识，可按轮次核对。会诊需匹配当前父编号与版次。来源、覆盖区间、核验人和录入时间保留在台账。外部数据源不存在时保持未知。核对检查当前目标、有效时间、来源及预约冲突，不能把预约、旧轮任务、同部位或最近登记当成唯一匹配。仅执行事实变化复用候选，版本或对照改变另建请求。失败行使用独立保存点，管理员不得读取报告原文或借重试替医生导入。
- 医生首页按授权档案统计，待办按对象与办理事项计数，未关闭计划按 OPEN 轮次计数，有效任务含待分派、待签收、执行中和待审核，交接不新增任务，执行中仅计 IN_PROGRESS。护士按当前承办，签收前及待交接另列最小摘要。患者按有效绑定及当前获准发布查询。管理员按科室汇总，任务总数含历史，状态分别计数。列表在授权后过滤再分页，日期按上海日历，精确到月在月末过后才算逾期。个人趋势按本人当前身份计最近六个自然月的临床操作。病例图按创建月计当前仍在发布的病例单，更正同一单不重复计数。有效执行任务指标与 kind=LIVE 列表取同一集合。管理员可见全局积压和旧配置待处理量。吞吐仅计当前配置最近十五个上海自然分钟成功的 INFER 次数，含当分钟，按时间排列，无请求时显示未采集。未知台账与零条有效任务分别展示。
- 任务 INFER 用短事务及 SKIP LOCKED 领取，推理在事务外，回写验证租约、配置、输入和版本。候选与 RECONCILE 衔接同事务，核对故障仅重试核对。心跳窗口 30 秒，推理观测取相同配置最近 5 分钟的执行，缺少新证据时不报健康。模型文字只交候选，引用位置与业务证据分别核实，错误码与资料不足分开。医护前台轮询与手动刷新均可发现变化。

## 迁移与接管限制

- [alembic.ini](../alembic.ini)、[迁移环境](../backend/migrations/env.py) 使用 psycopg 的 PostgreSQL 连接。隔离演练由 scripts/isolate.py 创建随机端口与临时内存数据目录，不使用日常库连接。scripts/demo.py 调用 Alembic upgrade head。backend/db.py 校验脚本唯一 head 与库当前版本完全一致。变更模型须添加迁移，并通过 command.check 和读写回归。不要对未知数据库执行迁移或降级。
- 0001 提供身份、档案、版本和执行，0002 增加核查及租约，0003 对来源不明的早期未签收任务保守要求协调重派，0004 保存明确公开的办理结果，0005 给消息增加授权关联，不能证明归属的旧详情提醒不展示。0006 调整未失效建议唯一键，0007 限定每轮一条外部回执。0008 记录所据病例单的确切版次，已有关联的未知版本保持空。0009 为 job_attempt 加入 transport，为 worker_heartbeat 加入 model_status。前者只记是否已发送、响应状态码及是否有可核实的生成返回，后者反映最近清单探测。旧行留空表示未知，均不包含原文。历史重复建议使旧唯一键无法恢复时，数据库将拒绝降级。删除新增列会丢失事实，正式升级前应在备份副本校验并演练恢复。
- 第一阶段只有 IndexedDB，无旧 PostgreSQL 生产库，也不自动导入模拟账号、附件和医疗事实。空库到 head 由演练脚本覆盖。测试另从 0001 带科室增量升级，并用已办理业务的临时 0002 快照验证升级前拒绝启动、升级后决定、责任、发布与患者回执保留。此范围不证明院内存量数据兼容。
- [迁移回归](../backend/tests/test_migrations.py) 还验证 0008 带业务历史到 0009 的升级和恢复，以及旧尝试的观测字段保持未知。单独复测可运行 `python -B -m pytest -q backend/tests/test_migrations.py`，仅在测试创建的临时库中演练降级。
