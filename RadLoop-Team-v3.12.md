# 影迹 RadLoop · V3.12 四人开发指南

**第一件事**　用同一目标、两份部位相反的新报告，演示医生如何回到正确版本的原句。再用同一个数据库连续演示保留预约、补登记、责任交接、患者确认、补充报告和下一轮待审。只有授权医生能确认本轮，下一轮不得一起关闭。

**技术决策已完成。** 采用 Fastro v0.20.0（b2c29003281834d5d4b51fb4e595773fb6995363）的 accounts-rbac 精简版、PostgreSQL 16、独立 Worker 和 SGLang，保留 React、TypeScript、Vite、Arco Design。无需再跑框架实验或单独设 RC 阶段。本包是正式开发起点。真实 API 接本地数据库，推理为显式模拟。自助开户、独立报告发现、真实推理及完整医疗验收仍在五天计划内。

**第一入口**　读 README.md 并从项目根运行。院内端、患者端和登录共用一个 Vite 8 应用，默认地址 http://127.0.0.1:15173/ 。页面按 Fastro 会话分流。正式路径和改动边界见 docs/frontend.md。离线原型不参与构建。不要把上游示例 API 和角色管理接回应用。

**第一次运行**　WSL2 Ubuntu 的 Linux 目录，准备 uv、Node 24、npm、Docker Compose v2、Python 和 curl。项目根依次执行以下命令。

```bash
bash scripts/radloop.sh prepare
bash scripts/radloop.sh init
bash scripts/radloop.sh start
bash scripts/radloop.sh check
```

打开 http://127.0.0.1:15173/ 。预置虚构账号只在本人 .local/ui_demo-actors.json 中查看。退出用 bash scripts/radloop.sh stop。切换热更新用 stop 后的 dev。浏览器测试依赖、端口冲突和数据库恢复见 README。前端职责和契约命令见 docs/frontend.md。

## V3.12 开发基础

前端直接基于 Arco Enterprise Admin 0fec2ff 的 Vite 8、主题、菜单权限、工作台、表单、通用表格和详情模块改造。使用 pnpm 8.15.9，根脚本可通过 npx 调用。保留 Fastro 作为身份和业务数据来源。现有岗位入口服务于最小流程，正式医疗报告发现和证据卡仍在五天任务内。原始模板与上一版设计资料均与工作树隔离。

## 1 · 四人各交付一个可演示结果

| 人员 | 负责结果 | 首次交给谁 |
|---|---|---|
| 1 号 | 两位患者独立登录，看到本人发布内容并完成回执 | 维护已有路由与查询客户端，给 2 号开户缺口 |
| 2 号 | 真实业务权限与事务，保留预约，重试只登记一次 | 维护 OpenAPI 快照、生成类型与资源范围，串行合并迁移 |
| 3 号 | 新报告到真实模型及可复查引文，失败可恢复 | 交 4 号四种候选样例，交 2 号表约束。独立演示一次作业恢复 |
| 4 号 | 负责人导入、医生核查和护士交接的院内操作 | 复用清单，开发证据卡，交 3 号证据字段，负责现场讲解 |

1、4 号可整体交换。2 号不包办 Worker、文档实现和前端。3 号先用真实事务演示领取与过期回写；若受阻，2 号只配对解决事务边界，3 号继续承担模型和报告适配。

## 2 · 开仓与首日两小时

1. 2 号解压一次，检查 README、.gitignore、LICENSE.md、docs/architecture.md、docs/build-checks.md。保留原始 V3.8 和独立实验。按赛事原文确认赛前代码使用、公开时间和归属。未核实前将已有部分标明赛前基线，不对外宣称赛期新增。
2. 仅仓库负责人做一次初始化。下面适用于尚未创建同名仓库的情况。在 WSL 内安装 git 与 GitHub CLI，执行 gh auth login --hostname github.com --git-protocol https --web 和 gh auth setup-git。核对 gh auth status 与 git var GIT_AUTHOR_IDENT，确保账号及提交署名符合预期。进入包含 README.md、backend 和 frontend 的 RadLoop 目录。

```bash
git init -b main
git add --all
git status --short
git ls-files | wc -l
```

首次解压应有 449 个跟踪文件。检查没有虚拟环境、本机账号或真实数据。确认后在相同目录运行以下命令。遇到错误先停止，不要强推。

```bash
git commit -m "RadLoop V3.12 pre-event development baseline"
git tag radloop-v3.12-base
gh repo create RadLoop --private --source=. --remote=origin --push
git push -u origin main
git push origin radloop-v3.12-base
gh repo view --web
```

如果 GitHub 已建空仓库，跳过 gh repo create，在推送前用 git remote add origin 设置实际 HTTPS 仓库地址。若已有提交或 README，先克隆并用新分支导入，走 PR。不要覆盖远端历史。新仓库默认使用私有可见性，比赛规则另核实。

3. 邀请另外三位成员。每人独立克隆，打开自己的 Codex 会话，按根 README 执行 prepare、init、start、check。日常停止用 stop。不要共享目录、虚拟环境或数据库卷。API 18080，网页 15173，PG 15434。真实联调入口 /，历史页面仅供设计参照。
4. 首 30 分钟同步 GPU、模型、时间和运行结果。30–60 分钟由 2 号核对 /docs，1、4 号确认组件，3 号给候选样例。60–120 分钟各自提交首个小任务的成功和反例证据。依赖未到时做组件测试、负例或协议适配，不让其他人等同一个 PR。

## 3 · 五天与六次集成

| 检查点 | 1 号 | 2 号 | 3 号 | 4 号 | 合并后一起验证 |
|---|---|---|---|---|---|
| I1 · D1 上午 S0–S2 | 核对侧栏、窄屏与双人隔离 | 核实空库与响应字段 | 模型探测、作业恢复 | 岗位统计筛选到证据卡定位 | 真实登录，未发布与无权用户看不到内容 |
| I2 · D1 晚 | 解绑与旧请求丢弃 | 生成类型、开户契约 | 候选模型、反向引文 | 错版本、缺证与失败 | 两条事项原文对应；反向文本和错误引文分别处理 |
| I3 · D2 S3 | 接自助开户、核验绑定 | 开放独立报告入口、审迁移 | 真实消费循环与引文校验 | 接提交与终态停轮询 | 新报告→数据库→独立 Worker→SGLang→医生原文。服务失败须可见 |
| I4 · D3 S4–S5 | 版本回执与双患者测试 | 计划变更、台账、事务 | 时间与对象提取 | 核对无预约分支与责任动作 | 同库保留 B1 和既往轮次，不重复任务。另库验证无预约与来源未知 |
| I5 · D4 S5–S6 | 改期和外院进度 | 处理审核冲突及下轮去重 | 补充更正及失效 | 两护士与医生回查 | 拒绝后原人负责，接收后旧人拒写。02 不关单，03 先建下轮，医生只关本轮。晚间冻结演示提交 |
| I6 · D5 S7 | 独立复现与材料 | 另库恢复、发布修复 | 效果对照和推理指标 | 从角色首页录制 90 秒演示 | 同一提交回放，披露失败、模拟、未测及赛前新增边界 |

每次集成由 2 号同步提交号，1 号记录结果，3、4 号各自提供接口与页面证据。主线只追加 fixtures/main/02.json 和 03.json。反向报告和 controls 各用独立空库。演示按病例业务日期。详情见 docs/tasks/S0.md 至 S7.md。

## 4 · 合作规则与减负

每个可验收动作从最新 origin/main 建短分支，如 feat/01-session、feat/02-coverage、feat/03-quotes、feat/04-review。已有未提交改动先保留。一个 PR 一个动作，附验收编号、输入、预期、反例、实际命令、失败和剩余缺口。1、4 互审，2、3 互审。只有 2 号合并公共迁移和锁文件。契约变更先给调用方字段和失败样例，再修改实现。保留多次提交，记录基线到最终提交的增量。

- D1 缺 GPU 时，3 号先交引文与错误处理，立即协调推理主机。D2 仍未连通则实报受阻，模拟只验证流程。
- D3 核心未打通时暂停外观扩展、额外统计、性能调参。保留资料不全、权限、原句、医生确认、交接与轮次边界。未交付的自助注册、外院补交等逐项登记，不能删验收。
- D4 后仅修影响主线和复现的缺陷。D5 的 90 秒建议用 15 秒说明漏登、25 秒展示责任与回执、30 秒展示目标交换和更正、15 秒展示医生确认与下一轮、5 秒说明数据及模式。

## 5 · 验收和证据

保留 A01–A22、P01–P10、R01–R13、UI01–UI10、Q01–Q06 共 61 项。在 docs/team/acceptance.csv 查编号与首要记录人，每人将结果追加到自己的 status，1 号汇总。参照 docs/team/verification.md 做交叉复核。PoC 日志、浏览器 E 编号和原型脚本不替代产品验收。公开 16 条仅作开发对照，独立未见组由 1 号保管。实测引用、误提请、漏提请、人工复核和失败率后再比较延迟与吞吐。不可声称临床效果。

## 6 · 每人复制自己的一段

完整卡片与文件所有权见 docs/team/README.md。

### 1 号 · 入口、患者与独立复现

```text
负责已接入的 AppLayout、共享 DataTable 和账号分流，回归侧栏和手机端，不重搭前端工程。
我是 RadLoop V3.12 的 1 号，负责入口、患者与独立复现。在当前独立克隆根目录工作。沿用已有 V3.12 工程和 Fastro 后端，保留现有 UI 设计，不做框架重选或整体重写。
先读 AGENTS.md、README.md、docs/frontend.md、docs/team/README.md、docs/team/01-patient.md、docs/team/interfaces.md 与 docs/team/status/01-patient.md，检查 Git 差异，保留已有修改。按目录分工执行，跨区改动交主改人。
按 README 检查本机依赖，缺少时在项目内准备。只用本地虚构数据。不要修改历史项目、共享实验环境、系统驱动或其他成员工作区。
本轮完成第一个可验收动作。验证患者登录和回执，不再拆入口。先补两个独立患者上下文的测试，覆盖未发布空列表、解绑后读不到旧计划、旧响应迟到和刷新。用 features/patient 和已有 useSession、useRead 实现所需页面状态。
给 4 号共享查询与错误处理样例，给 2 号自助开户与绑定字段。同步浏览器回归结果。
先写反例，再改实现。执行 bash scripts/check-team.sh，按变更实际执行 bash scripts/radloop.sh build 和 bash scripts/radloop.sh browser。集成和浏览器测试开始前停止本工作区开发服务，勿打断其他人的进程。
后端尚未支持开户时，先完成已预置患者的端到端路径。缺的接口用测试替身验证组件，禁止上线模拟登录。
在 docs/team/status/01-patient.md 写明变更、实际命令、结果、失败证据、对应验收编号和下一步。区分原型、模拟、真实接口与真实模型。自主完成允许范围内的操作，不清库、不自动提交或推送。
```

### 2 号 · 后端集成、授权与随访事务

```text
保留 Fastro 会话及服务端授权，复核工作台数据范围、管理员非医疗边界和无预约分支。
我是 RadLoop V3.12 的 2 号，负责后端集成、授权与随访事务。在当前独立克隆根目录工作。沿用已有 V3.12 工程和 Fastro 后端，保留现有 UI 设计，不做框架重选或整体重写。
先读 AGENTS.md、README.md、docs/frontend.md、docs/team/README.md、docs/team/02-core.md、docs/team/interfaces.md 与 docs/team/status/02-core.md，检查 Git 差异，保留已有修改。按目录分工执行，跨区改动交主改人。
按 README 检查本机依赖，缺少时在项目内准备。只用本地虚构数据。不要修改历史项目、共享实验环境、系统驱动或其他成员工作区。
本轮完成第一个可验收动作。沿用 Fastro 与现有迁移，先将 session、staff、me 的宽泛返回收紧为与真实值一致的 Pydantic 模型，含可空字段。验证管理员拒读、患者只见已发布、旧版本冲突。对照实际 /openapi.json，更新快照与生成类型并复跑前端构建。
给 1、4 号生成类型差异与 401/403/409 样例。给 3 号独立报告入口的挂载与授权约定。你独占迁移顺序及全局快照。
先写反例，再改实现。执行 bash scripts/check-team.sh，按变更实际执行 bash scripts/radloop.sh integration 和实际接口响应核对。集成和浏览器测试开始前停止本工作区开发服务，勿打断其他人的进程。
模型未到时用标注模拟的候选验证事务。禁止重新裁剪、改旧迁移或用超级管理员承担医疗角色。
在 docs/team/status/02-core.md 写明变更、实际命令、结果、失败证据、对应验收编号和下一步。区分原型、模拟、真实接口与真实模型。自主完成允许范围内的操作，不清库、不自动提交或推送。
```

### 3 号 · 报告、作业与 SGLang

```text
报告与作业接口仅交付许可字段，明确标注真实与模拟状态，禁止直接复用模板的直播监控。
我是 RadLoop V3.12 的 3 号，负责报告、作业与 SGLang。在当前独立克隆根目录工作。沿用已有 V3.12 工程和 Fastro 后端，保留现有 UI 设计，不做框架重选或整体重写。
先读 AGENTS.md、README.md、docs/frontend.md、docs/team/README.md、docs/team/03-inference.md、docs/team/interfaces.md 与 docs/team/status/03-inference.md，检查 Git 差异，保留已有修改。按目录分工执行，跨区改动交主改人。
按 README 检查本机依赖，缺少时在项目内准备。只用本地虚构数据。不要修改历史项目、共享实验环境、系统驱动或其他成员工作区。
本轮完成第一个可验收动作。在 reports 中补齐作业、候选与文档版本的响应模型和引文校验测试。先对比 main/02 和 controls/swap-target，再测同句左右目标交换、错版本、错误偏移和超时。独立演示中断恢复，GPU 可用时实测本地 SGLang 并保留请求证据。
交 2 号字段与约束，交 4 号支持、未评价、冲突、缺证及技术失败样例。不要改全局快照和生成类型。
先写反例，再改实现。执行 bash scripts/check-team.sh，按变更实际执行 bash scripts/radloop.sh integration、python3 research/test_research.py 和真实推理记录。集成和浏览器测试开始前停止本工作区开发服务，勿打断其他人的进程。
没有 GPU 时完成适配器、失败和语义反例，标未测。不要用公开病例 ID、顺序或标准答案做判断。
在 docs/team/status/03-inference.md 写明变更、实际命令、结果、失败证据、对应验收编号和下一步。区分原型、模拟、真实接口与真实模型。自主完成允许范围内的操作，不清库、不自动提交或推送。
```

### 4 号 · 院内核查、责任操作与演示

```text
从 DashboardPage、ReviewPage 和 status.ts 继续。复用统计筛选与事项处理页，先做原句证据卡，不重写侧栏。
我是 RadLoop V3.12 的 4 号，负责院内核查、责任操作与演示。在当前独立克隆根目录工作。沿用已有 V3.12 工程和 Fastro 后端，保留现有 UI 设计，不做框架重选或整体重写。
先读 AGENTS.md、README.md、docs/frontend.md、docs/team/README.md、docs/team/04-staff.md、docs/team/interfaces.md 与 docs/team/status/04-staff.md，检查 Git 差异，保留已有修改。按目录分工执行，跨区改动交主改人。
按 README 检查本机依赖，缺少时在项目内准备。只用本地虚构数据。不要修改历史项目、共享实验环境、系统驱动或其他成员工作区。
本轮完成第一个可验收动作。从 ReviewPage 的 Evidence 和 useEvidence 开始，先交可定位原句的证据卡。任务筛选和页面容器已就绪。验证两事项互不串文、版本不符时拒绝高亮、缺证和作业失败分开显示。样例只能用于组件测试。
交 3 号引用定位和作业字段缺口，交 1 号院内浏览器用例。路由已挂载，新增页面只向 1 号提出契约。
先写反例，再改实现。执行 bash scripts/check-team.sh，按变更实际执行 bash scripts/radloop.sh build、bash scripts/radloop.sh browser 和院内组件测试。集成和浏览器测试开始前停止本工作区开发服务，勿打断其他人的进程。
候选字段未到时先用测试宿主。不要写死引文、改公共入口或把前端按钮当成授权。
在 docs/team/status/04-staff.md 写明变更、实际命令、结果、失败证据、对应验收编号和下一步。区分原型、模拟、真实接口与真实模型。自主完成允许范围内的操作，不清库、不自动提交或推送。
```
