# RadLoop · 影迹

**报告建议复查，谁在跟进？复查报告到了，原来的病灶得到评价了吗？** 影迹是一个医学影像随访协作系统。本地大模型可以从签署的文字报告中提取建议和原句。系统核对计划、任务与复查材料，帮助医护发现遗漏，并在报告更正后追溯受影响的决定。

**第三阶段主体工程已完成。** 医生、护士、患者和管理员四端已接入 FastAPI 与 PostgreSQL，并用 SGLang 和 DaisyRose-27B-NVFP4 完成本机联调。正式医疗决定由医生作出。推理默认关闭，仍可全程人工办理。项目仅用于虚构资料的工程验证与受控演示，尚未验证临床有效性。

[随访案例](#一次右肺结节随访) · [四端界面](#四端如何协作) · [快速开始](#快速开始) · [验收与限制](#开发进度与已知限制) · [开发文档](#工程与文档)

**医生核查详情**　会诊把十月复查改到九月。患者已有九月预约，为什么仍提示“疑似漏登”？

![医生核对原报告和正式会诊的原句、台账覆盖范围及已匹配预约，右侧提示九月疑似漏登](docs/assets/readme/doctor-review.png)

预约记录了时间和地点，医生还需要核实谁在负责本轮任务。图中台账覆盖充分，却查不到有效任务。

本页截图使用正式前端、FastAPI、独立 Worker 和临时 PostgreSQL。案例均为虚构，候选来自受控测试提供方 `fixture`。真实模型的历史表现见[实机记录](docs/engineering-audit.md)。

## 从报告中找出需要跟进的问题

| 场景 | 容易漏掉什么 | 影迹怎样帮助核实 |
| --- | --- | --- |
| 报告建议复查 | 尚未建计划，任务列表里查不到 | 从原件核对目标、时间和执行台账。覆盖不明时先请主管核实 |
| 患者已有预约 | 约了检查，仍可能无人跟进 | 分别查预约、有效任务和承办人。多条预约匹配时由主管选择 |
| 患者交了报告 | 报告可能只评价了另一处病灶 | 对照本轮目标、原句和版本，依据不足时保留任务并要求补证 |
| 会诊或补充件改变意见 | 讨论可能被误当成正式变更 | 查签署状态、所指原件和替代范围，保留未受影响的依据 |
| 结案依据被更正 | 患者可能继续看到已失效的结果 | 暂停展示受影响的结论，保留历史决定，由主管复核后重新公开 |

## 一次右肺结节随访

以下沿用[标准案例 T2、T3](docs/phase2-acceptance.md)的虚构原文和历史日期。要跟进的目标是**右肺上叶结节**。

> 建议 2026 年 10 月复查胸部 CT，对照右肺上叶结节。

1. **核实建议。** 医生录入原报告和正式会诊。会诊把复查改到九月。开启推理时，模型提取两份原文中的建议和引文。系统确认台账来源可信、覆盖充分，仍无有效匹配任务，才提示“疑似漏登”。
2. **落实执行。** 主管核实原句后确认计划，登记任务，沿用已有预约，发布安排并分派护士。护士签收跟进，患者对这一版安排确认收到。每一步各有记录。
3. **发现缺口。** 患者上传复查报告，护士核对材料并递交。报告写着“左肺下叶结节已评价，大小稳定。右肺上叶结节本次未评价。”主管要求补证，本轮继续跟进。
4. **核实后决定。** 补充件关联到原报告的确切版本。护士再核对，医生对照病灶定位、会诊和补充原句，依据充分后确认本轮结果。补充件另提的次年三月建议可先独立审核，登记和发布下一轮还需另行办理。

```mermaid
flowchart TD
    R[医生录入签署报告] --> A[可选 AI 提取候选和原句]
    A --> S[系统核对台账、计划和任务]
    S --> D[主管医生核实原件]
    R -->|关闭推理或提取失败| D
    D --> P[医生确认计划、登记并发布]
    P --> N[护士签收并协调执行]
    P --> U[患者确认收到并上传材料]
    N --> V[护士核对材料并递交]
    U --> V
    V --> T{医生核实原目标}
    T -->|依据不足| B[要求补证，患者补交]
    B --> V
    T -->|依据充分| C[医生确认本轮结果]
    V -.另有新建议.-> F[医生独立审核下一轮]
```

## 四端如何协作

| 角色 | 可以办理 | 权限边界 |
| --- | --- | --- |
| 主管医生 | 核对原文、修订计划、登记分派、发布、补证、完成及复核 | 按当前主管关系办理，院内核实理由与患者可见要求分开 |
| 护士 | 签收、联系、协调预约、处理反馈、核验材料、交接 | 签收前只见摘要，交接成功后原承办人失权，结案由医生决定 |
| 患者 | 确认安排、申请改期、反馈、上传报告和补证 | 限本人有效绑定下的公开内容和获准进度，重发后需重新回执 |
| 管理员 | 管理账号、科室和权限，查看系统监控、脱敏推理记录和审计 | 管理权限不授予病历原文或医疗审核权 |

<details>
<summary>护士端 · 材料已经核对，为什么还不能结案？</summary>

护士核实了身份、检查项目、日期和材料完整性。左侧报告末句写明右肺上叶结节本次未评价，仍需医生处理。

![护士端的复查报告预览和已核对的材料信息，右肺上叶结节仍未评价](docs/assets/readme/nurse-report.png)

</details>

<details>
<summary>患者端 · 从确认安排到收到补证要求</summary>

| 收到安排，核对时间和责任人 | 已回执，按医生要求补交材料 |
| --- | --- |
| ![患者手机上的九月胸部 CT 安排和确认收到按钮](docs/assets/readme/patient-followup.png) | ![同一轮次已回执，患者看到补充原始目标评价的要求](docs/assets/readme/patient-supplement.png) |

</details>

<details>
<summary>管理端 · 如何分辨业务核对和模型调用？</summary>

本次画面使用测试提供方。管理员可见两个核查作业，实际发出的模型 HTTP 请求和模型返回均为零。核对次数可随业务变化增加。

![管理员 AI 推理中心显示 fixture、核查作业、业务核对和模型返回计数](docs/assets/readme/admin-inference.png)

</details>

## AI 如何参与业务

| 责任方 | 输入与处理 | 产出 |
| --- | --- | --- |
| 本地模型 | 读取任务所需的报告文字、日期、版次和必要的目标或对照信息 | 随访建议、指定目标的评价、补充与撤销候选，以及原文引文 |
| 后端服务 | 逐字定位引文，检查来源版本、目标和替代关系，再核对计划、台账与责任 | 带依据的待核实事项。台账变化可复用候选，过期结果不能覆盖新版 |
| 主管医生 | 对照完整原件判断含义，确认、修改或驳回，必要时补证 | 有操作者和依据记录的正式决定，按权限另行公开 |

**找到原句只说明这段文字存在。** 提及病灶、明确未评价、只评价别处和已评价必须分开。模型未提取到候选时仍可核对原件。资料不足需补证，技术故障可直接走人工路径。系统处理文字报告，不读取 CT 影像作诊断。

在正式后端，主管医生可从「待办事项」或核查记录打开「未提取到候选的报告」和「处理失败的报告」。即使报告已离开最近 5 份，也可按姓名、报告编号或作业提交日期查找。点击「核对原文」，确有建议时可从当前版「人工制定计划」。查看不会自动登记决定，一项目标的在办任务也不能代表整份报告已核实。

## 系统架构

```mermaid
flowchart TD
    UI["四端浏览器 · React / TypeScript / Arco Design"] --> H[业务 Service 与 HTTP 层]
    H --> API[FastAPI 业务服务]
    API <--> DB[(PostgreSQL)]
    W[独立 Worker] <-->|作业、候选、核对记录| DB
    W --> I[推理契约与 SGLang 适配器]
    I <-->|本机 HTTP| L["DaisyRose-27B-NVFP4"]
```

前端用 Vite 构建，各端通过统一 HTTP 层访问 API。API 与 Worker 复用后端业务服务，使用 SQLAlchemy 访问数据、Alembic 管理迁移。后端按会话、科室、责任、档案绑定、状态和版本授权，关键写入重验幂等与证据。浏览器不直连模型，模型不访问业务库。

## 开发进度与已知限制

| 阶段 | 已交付范围 |
| --- | --- |
| 第一阶段 | 四端页面、交互和浏览器 Mock，保留为独立开发与回归入口 |
| 第二阶段 | FastAPI、PostgreSQL、角色授权、业务事务、版本追溯与人工办理 |
| 第三阶段 | 本机 SGLang 联调、跨端核查、证据保护、独立验收与全栈 CI |

[第三阶段独立验收](docs/phase3-final-acceptance.md)结论为 **B 类，限受控演示**。26 项中直接通过 13 项、修复后通过 8 项、保留失败 5 项。[模型评测](docs/phase3-final/model.md)中，历史留出集严格通过 29/36，另行冻结的 H 组为 11/14。各批次单独统计，模型分数不能代替业务回归结果。

上述数字来自历史虚构样本。模型会漏提、误提、跨目标归属错误，同一输入也可能得到不同结果。复杂语义须由医生核实。已知标识检查无法保证任意文本都已脱敏。**禁止输入真实病历、联系方式或日常口令。** 尚未开展医院生产部署、临床验证或 AMD 实机验证。

## 快速开始

仓库需要 GitHub 读取权限和本机认证。普通克隆默认检出正式基线 `main`。

```bash
git clone https://github.com/sailtflores400-web/RadLoop.git
cd RadLoop
```

已有克隆先用 `git status -sb` 检查并妥善保存个人工作。确认工作区干净、远端正确后，执行 `git fetch origin`、`git switch main`、`git pull --ff-only origin main`。不能快进时保留原分支并检查差异。

| 我想做什么 | 业务与数据 | 推理与 GPU |
| --- | --- | --- |
| [前端 Mock](#前端-mock) · 体验页面 | MSW 和浏览器 IndexedDB | 模拟，无需 GPU |
| [真实后端](#真实后端) · 演练四端业务 | FastAPI 和 PostgreSQL | 默认关闭，无需 GPU |
| [真实 AI](#接入真实-sglang) · 核对模型输出 | 同一后端和数据库 | 需可用的本机 SGLang 模型服务与 GPU |

### 前端 Mock

推荐 Node.js 24 和 npm 11。[依赖版本要求](docs/development.md#a--第一阶段隔离回归)为 Node.js 20.19+（20 系列）、22.13+（22 系列）或 24 及以上。在仓库根执行，无需 Python、Docker 或模型。

```bash
(cd frontend && npm ci && npm run dev)
```

打开[开发登录页](http://127.0.0.1:15174/)，选择“演示体验”。[开发配置](frontend/.env.development)默认启用 MSW，虚构数据保存在当前浏览器和站点下。按 Ctrl+C 停止开发服务器，数据仍保留。演示身份仅在该模式有效。[正式构建](frontend/vite.config.ts)强制关闭 Mock，排除模拟代码与 Service Worker 文件。

### 真实后端

在 Linux 或 WSL 准备 Python 3.11+、Node.js 24、npm 和可运行 `postgres:16-alpine` 的 Docker。从新克隆的根目录执行，若已按锁文件安装前端依赖可略过 `npm ci`。

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r backend/requirements.txt
(cd frontend && npm ci && npm run build)
python -m scripts.demo --port 18182
```

1. 在交互终端私下设置本轮员工共用的临时口令（12–64 字符）。脚本创建隔离 PostgreSQL，迁移至最新版本并初始化虚构科室和员工。API 提供正式前端，Worker 启动，推理默认关闭。
2. 分标签打开[四端登录页](http://127.0.0.1:18182/)。医生 `doc` 建档并建立目标，护士 `nurse` 接办，管理员 `manager` 查监控。患者在注册页用虚构资料注册，经隔离验证码和主管签发的一次性绑定码关联档案。空库没有预置患者，可照[人工随访 T1](docs/phase2-acceptance.md)操作。
3. 按 Ctrl+C 结束本次演练并释放临时库。需要跨重启保留数据时，按[运行手册 C](docs/development.md#c--单人持久化开发)单独准备开发卷。请勿连接已有业务库。

### 接入真实 SGLang

先完成真实后端的环境准备和构建，结束上一轮临时演练。模型服务与权重须在仓库外独立准备。历史联调用 NVIDIA RTX 5090 D、SGLang 和 `RadixArk/DaisyRose-27B-NVFP4`，详见[快照与参数](docs/phase3-final/model.md)。

```bash
curl --fail --max-time 5 http://127.0.0.1:30000/v1/models
```

确认清单含 `DaisyRose-27B-NVFP4`，服务支持结构化输出。在仓库根激活 Python 环境，按[推理手册](inference/README.md#本机-sglang-适配与验收)为本轮创建一份仓库外的临时配置。若本机服务名或端口不同，先核对并替换对应值。

```bash
CFG=$(mktemp /tmp/radloop-XXXXXX.toml)
cat > "$CFG" <<'TOML'
provider = "http"
protocol = "sglang"
endpoint = "http://127.0.0.1:30000/v1/chat/completions"
model = "DaisyRose-27B-NVFP4"
prompt = "radloop-extract-v7"
timeout = 60.0
retries = 0
concurrency = 1
max_input = 64000
max_output = 64000
TOML
python -m scripts.demo --config "$CFG" --port 18182
```

按[演示手册](docs/phase3-final/demo.md)录入虚构报告。本次演练结束后可删除上述临时 TOML 文件。医生从“待办事项”进入核查详情，对照原句与版次。管理员在“系统监控”和“AI 推理中心”分别核对 Worker 心跳、模型清单和实际生成返回。清单可达不保证生成成功。

**无 GPU 时的两种测试**　`python -m scripts.demo --config inference/examples/fixture.toml` 使用按完整输入匹配的受控提供方，仅供[标准案例](docs/phase2-acceptance.md)回归。`python -m scripts.demo --browser --unavailable` 用独占的未监听端口测试故障后人工办理，需要 Playwright，不影响现有模型服务。

## 自动化测试与持续集成

在仓库根执行。后端使用已激活的 Python 环境，前端使用 Node.js，接口检查会比对生成的 OpenAPI 契约。浏览器检查需 Playwright Chromium 及系统库，详见[运行手册 D](docs/development.md#d--自动化隔离测试)。命令格式为 `sh scripts/check.sh quick`，按下表替换最后一个参数。

| 参数 | 检查范围 | 主要依赖 |
| --- | --- | --- |
| `quick` | Ruff、独立推理、前端架构、接口、类型和普通单测 | 前后端 |
| `backend` | 静态检查、冻结证据、迁移、权限、事务、HTTP 与后台作业 | 后端、Docker |
| `frontend` | 架构、接口、两种单测、类型、构建与生产冒烟 | 前端、浏览器 |
| `full` | 依次执行后端和前端检查 | 以上全部 |
| `browser` | Mock、人工、受控提供方及不可达场景 | 以上全部，先完成构建 |

提交前可运行下列命令。第一条包含正式构建，第二条复用构建结果。

```bash
sh scripts/check.sh full
sh scripts/check.sh browser
```

[GitHub Actions](.github/workflows/radloop.yml)在 PR 及推送到 `main`、`feature/phase2-backend`、`feature/phase3-sglang` 时运行后端与前端作业，包含独立交接检查和生产冒烟。手动运行时可选 `browsers` 追加浏览器回归。真实 GPU 推理单独在本机验证。

## 工程与文档

| 入口 | 内容 |
| --- | --- |
| [业务与角色权限](docs/business.md) · [标准案例](docs/phase2-acceptance.md) | 原件、责任、公开范围与 T1–T6 验收 |
| [frontend/](frontend/) · [backend/](backend/) | 四端页面、[HTTP 契约](frontend/contracts/openapi.yaml)、业务服务和迁移，参阅[工程架构](docs/architecture.md)与[数据库关系](docs/database.md) |
| [inference/](inference/README.md) · [scripts/](scripts/) | 推理契约、适配器、隔离演练与交接验证 |
| [运行手册](docs/development.md) · [团队基线](docs/team/README.md) · [协作规则](AGENTS.md) | 开发环境、分支与 [CI 工作流](.github/workflows/) |
| [第三阶段总结](docs/phase3.md) · [比赛演示](docs/phase3-final/demo.md) | 实机联调、原文与操作顺序 |
| [逐项验收](docs/phase3-final/cases.md) · [缺陷记录](docs/phase3-final/defects.md) · [工程审计](docs/engineering-audit.md) | 已修复风险、失败案例和复验依据 |
| [离线评测 HTML](docs/phase3-evaluation/index.html) · [逐例数据](docs/phase3-evaluation/cases.csv) | GitHub 显示文件内容。克隆后用本地浏览器打开 HTML 查看交互报告 |

## 许可证与第三方声明

RadLoop 是 Zero-to-SGLang Hackathon 项目。请保留[上游 MIT 许可证](LICENSE.md)、[前端 MIT 许可证](frontend/LICENSE)和[第三方资源声明](frontend/public/licenses/README.txt)。分发前端构建产物时保留完整的 `licenses/` 目录。
