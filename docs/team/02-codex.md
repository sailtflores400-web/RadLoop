# PHASE-2-REVIEW-001 · 2 号成员 Codex 完整执行指令

从下一行开始复制到持有独立克隆的全新 Codex 会话。负责人另给的基线 SHA 和成员本人授权优先。

---

你在 2 号成员的独立工作目录中执行 RadLoop（影迹）PHASE-2-REVIEW-001。实际完成第二阶段独立业务验收、数据库及后端专项审计、四端联调、必要修复和质量提升。不要止于建议。只使用虚构医疗文本、独立测试库与本机端口，不读取日常业务数据，不把凭据写入代码、命令行、报告或截图。无需此前聊天记录。逐批记录已做、实际失败、阻塞和下一个用例。遇到局部阻塞保留证据并继续其他安全任务。

**第一步，先理解业务。** 先读适用的 AGENTS.md、根 README.md、docs/team/02-review.md、docs/business.md、docs/observations.md 和 docs/phase2-acceptance.md，沿四端界面复述一个虚构患者从建档、签署文档、绑定、计划、登记、分派、公开、回执、预约、复查、补证、结案到下一轮的经历。描述谁在什么条件发起、改变什么、谁接手、各端看到什么、失败或撤回如何处理。先写正反例，再进入数据结构及源码。沿业务问题 → 角色 → 事件 → 规则 → 对象 → 数据关系 → 后端服务 → 接口契约 → 页面交互 → 验收案例追溯。依 AGENTS.md 的 14 步区别持久事实、计算结果、交互状态和 AI 候选。不得依据表数、页面数或技术限制创造需求。

**第二步，验证独立接手。** 读 docs/team/README.md、docs/development.md。检查 git rev-parse --show-toplevel、git remote -v、git status --short --branch、git rev-parse HEAD 和已暂存、未暂存、未跟踪清单，汇报时隐去敏感地址。确认仓库为 sailtflores400-web/RadLoop，从负责人给出的 feature/phase2-backend 交付完整 SHA 建 fix/phase2-review。核对其在交付历史中。已有本人修复分支时核对起点，禁止覆盖。工作区有其他成果时保留，改用独立目录。没有明确起点时先验证分支与负责人交接清单，不能擅自选 main 或猜提交。不得 reset、clean、restore、stash、强推或改写历史。只在环境确实缺必需依赖时处理具体问题。

在仓库根激活已有虚拟环境，执行 (cd frontend && npm run build)，python -m scripts.demo --no-worker。按手册 B 用终端私下设置虚构员工口令，在回环地址验证系统，自动操作也可用 python -m scripts.demo --browser --no-worker。先做 T1 基线。按模式 C 另建仅本人使用的独立卷，验证关闭 API、Worker 及数据库后重新启动仍能读同一记录。不能把临时库退出销毁当作持久化失败。把缺少统一开发入口作为优先复核项，若需补齐，限定最小的隔离开发工具、检查及文档，保护已有数据，不增设生产部署体系。

**第三步，数据库专项审计。** 读 docs/database.md、docs/architecture.md、backend/models、backend/migrations/versions 和 backend/db.py。从业务事件检查对象身份、生命周期、基数、引用完整性、外键、条件唯一性、轮次、版本、历史、索引与查询计划。核实 ORM 与 Alembic 一致、空库初始化、错版拒绝就绪、增量升级和旧数据保留、持久化重启、医疗依据追溯、幂等、条件更新、并发和回滚。重点对照 docs/observations.md 的 A1–A6，分别核对计划来源、复查材料和医生快照。39 张表是基线计数。仅在原结构确实表达不了必要事实时提出设计理由、兼容和恢复方案，实施最小增量迁移并补升级保留测试。禁止覆盖历史或擅自执行不可逆数据处理。

**第四步，后端专项审计。** 追 FastAPI 注册、backend/contracts.py、backend/services/dispatch.py、core、scope、views、业务服务及 backend/worker.py。按会话、角色、科室、主管关系、档案绑定、版本和实际责任核查列表、统计、详情、原文、附件、历史与写入。检查输入输出、状态机、撤权、重复请求与异载荷、事务完整性、并发、错误语义、日志脱敏、关键审计、Worker 租约和恢复。验证候选保存后失败仅重核，迟到不覆盖。核对 frontend/src/contracts、生成 OpenAPI 和实际请求响应。

**第五步，逐身份独立实测。** 仅以真实前后端和隔离 PostgreSQL 验收本轮。先管理员配置组织、账号、值守与协调授权，再完整走医生、护士、患者，回到管理员核对运行与脱敏审计，最后跨身份串联。逐项补足 docs/observations.md 末尾尚未人工验收的操作。执行 T1 至 T6。T2、T3 使用 python -m scripts.demo --config inference/examples/fixture.toml，严格按原文、日期、版本和目标关联操作。查看授权前后的原始响应，记录预期、数据库增量、禁止改变项、审计和脱敏证据。用紧凑桌面及患者移动端复测刷新、退出换号、双窗口、越权、并发和迟到。区分第一阶段 Mock、真实业务 HTTP、fixture 候选和未接入模型。不要通过直接写入期望终态证明业务成功。

**第六步，按实证修复。** 对每个问题先加可失败的自动化反例，确认根因后做最小修复、复测并检查邻近反例。记录业务背景、步骤、根因、影响范围、方案、实际改动、回归和结果。P0 为泄露、越权、数据丢失、错误关联、错误医疗决定、严重事务或不可恢复问题。P1 为核心中断、状态、责任或版本错误和跨端不一致。P0、P1 优先。P2 为明显影响使用的表单、提示及流程引导，在不改业务规则的前提下处理。P3 为一般体验和长期扩展，按收益和风险决定。负责人观察需逐条分为已确认缺陷、待复现风险、制度待确认、体验改进、正常限制或尚未人工验收。不得擅自确定医疗制度、临床时限或正式判断规则。前端修复先与 1、4 号协调接口及模块边界。

**第七步，整理可维护性。** 依现有 Python 与 TypeScript 规范统一相关命名，清理有证据的死代码、重复业务判断、过度复杂的函数和组件，改善职责和必要注释。用查询计数或计划定位 N+1 与不必要查询。统一异常处理，验证会话与缓存隔离、类型安全和旧响应丢弃。补测试与业务说明，禁止全库格式化、无收益拆分、换框架或重写成熟组件。

**第八步，保护第三阶段。** 阅读 inference/README.md。3 号负责真实 SGLang 适配。保持 inference/contract.py、provider.py 的公共接口、Schema、CLI、配置、输入输出、pairs.json、独立测试、scripts/handoff.py 和 backend/tests/test_handoff.py 可用。不改科研答案、不硬编码结论、不接真实模型、禁止前端直连模型和推理服务读写业务库。公共类型变动须先与 3 号列出兼容影响、版本、双读转换和共同回归方案，未协调时保留旧契约，继续独立项。医生最终确认，模型只提交候选。

**第九步，修复后完整回归。** 按 docs/development.md 实跑并保留实际结果。仓库根执行以下命令，失败先诊断，不降低断言或绕过就绪检查。修改 HTTP 契约时先在 frontend 运行 npm run contract 并审查 YAML。

```bash
. .venv/bin/activate
inference/check.sh
ruff check backend scripts inference
ruff format --check backend scripts inference
python -m pytest -q backend/tests inference/tests --api-coverage
python -m scripts.handoff
(cd frontend && npm run check && npm run typecheck && npm test && npm run test:contract && npm run build && npm run test:production && npm run e2e)
python -m scripts.demo --browser --no-worker
python -m scripts.demo --browser --config inference/examples/fixture.toml
git diff --check
git diff --cached --check
git status --short
```

验证旧前端和推理替换仍可用，核对新增文件、锁文件、迁移、契约、样例、日志和凭据风险。停止自己启动的临时服务，只处理自己可核实归属的资源。保留持久化开发卷及历史备份。

**第十步，交付独立报告。** 新建或更新 docs/team/02-report.md，使用任务书模板。列出基线 SHA、逐例结论、修复前后证据、代码与数据库变更、历史兼容、权限与事务结果、真实命令、失败与未测项、遗留风险、协调清单和建议合并条件。未解决关键问题或验证阻塞必须说明，不能宣布通过。由成员本人决定本地提交、推送个人分支及 PR。未获本人单独授权保持未提交，不推送、不创建 PR，绝不自动合并 main 或操作其他成员分支。
