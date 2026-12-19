# RadLoop · 影迹

**医学影像随访协作系统。** 报告建议复查，谁在跟进？复查结果到了，原来的病灶得到评价了吗？影迹让医生、护士和患者在同一轮随访中协作。

[快速开始](#快速开始) · [四端协作](#四端协作) · [人工核查](#ai-与人工核查)

![医生核查详情，左侧标出右肺上叶结节的九月复查原句，右侧显示台账已覆盖、未找到有效任务](docs/assets/readme/doctor-review.png)

**医生工作台**　左侧是本机 SGLang 提取的复查原句。右侧显示医生核实的台账已覆盖九月，但未找到有效任务，提示「疑似漏登」。截图均来自虚构病例演练，点击可放大。

## 一次随访

**报告收到了，为什么还要补证？**

1. 一月报告建议九月复查**右肺上叶结节**。医生确认计划、登记任务并分派护士。安排发布后，患者确认收到。变更后重新发布，患者需再次确认。
2. 九月患者上传报告，护士核对身份、检查项目、日期和材料完整性。报告写着「左肺下叶结节已评价，较前未见明显变化。右肺上叶结节本次未评价。」
3. 主管医生要求补证。补充件明确了右侧对照结果，医生核实定位和原句后确认本轮完成。补充件另提次年三月复查，医生独立审核并登记了下一轮。新安排仍待发布。

```mermaid
flowchart TD
    D[医生核实原件和台账] --> P[确认计划、登记并发布]
    P --> N[护士协调]
    P --> U[患者回执与上传]
    N --> V[护士核对并递交]
    U --> V
    V --> T{医生核实原目标}
    T -->|依据不足| S[患者补证]
    S --> V
    T -->|依据充分| C[医生确认结果]
```

## 四端协作

| 角色 | 日常工作 | 可见范围 |
| --- | --- | --- |
| 医生 | 核对证据、确认计划、登记、发布、补证和结案 | 当前主管的档案，转交后原主管失权 |
| 护士 | 签收、联系、改期协调、核对材料和交接 | 签收前仅摘要，交接成功后由新责任人接手 |
| 患者 | 确认安排、反馈、申请改期、交材料和查看结果 | 本人绑定档案的公开内容、本人材料和获准进度 |
| 管理员 | 账号与权限、运行监控和审计 | 技术指标与脱敏记录，无医疗审核权限 |

### 患者手机端

患者先确认安排，按任务上传文字报告。需要补证时，详情页会显示医生要求补充的内容。

<p align="center">
  <a href="docs/assets/readme/patient-followup.png"><img src="docs/assets/readme/patient-followup.png" width="240" alt="患者核对胸部 CT 安排、责任人和确认入口"></a>
  <a href="docs/assets/readme/patient-upload.png"><img src="docs/assets/readme/patient-upload.png" width="240" alt="患者按任务上传虚构文字报告"></a>
  <a href="docs/assets/readme/patient-supplement.png"><img src="docs/assets/readme/patient-supplement.png" width="240" alt="患者查看医生要求补充的右肺上叶结节对照评价"></a>
</p>

<details>
<summary>护士端 · 对照原文和本轮任务</summary>

左侧是患者提交的原件，右侧是本次材料的核对记录。医生仍需判断原目标能否结案。

![护士核对患者身份、日期、报告和附件，原文中右肺上叶结节未评价](docs/assets/readme/nurse-report.png)

</details>

<details>
<summary>管理员端 · 为什么只有 3 次模型请求，却有 15 次业务核对？</summary>

原始报告、复查报告和补充件各调用一次模型。台账、计划或责任变化后，Worker 可以复用候选重新核对。保存次数包含合法空结果。

![AI 推理中心显示 DaisyRose、SGLang、3 次模型返回和 15 次业务核对](docs/assets/readme/admin-inference.png)

</details>

## AI 与人工核查

本地模型从文字报告中提取目标、项目、时间、条件与引文。系统核对原文位置、来源版本、台账、有效计划和执行任务。**AI 不会自动登记、发布或结案。** 医生作出正式决定。

- **没有候选**　从「待办事项」打开「未提取到候选的报告」。即使已离开最近五份，也可按姓名、报告编号、原文关键词和作业提交日期查找。
- **已有候选**　打开「已提取候选的报告」，对照原文逐项检查。候选数包含讨论意见。一项计划不能说明整份报告都已核实。
- **处理失败**　打开「处理失败的报告」核对原件，继续人工制定计划。推理关闭时也可在档案中办理。

<details>
<summary>医生端 · 模型漏掉另一处结节的新建议时怎样接手？</summary>

这份虚构报告先记录已执行的旧安排，随后建议次年四月复查另一目标。真实模型首答为空。下图在隔离环境回放这一首答，医生从原文选定左肺舌段结节，自行填写项目和月份。

![医生选择关联版本和左肺舌段结节，人工填写胸部 CT 与 2027 年 4 月](docs/assets/readme/manual-review.png)

</details>

## 系统架构

```mermaid
flowchart TD
    UI[四端浏览器] -->|业务 HTTP| API[FastAPI]
    API <--> DB[(PostgreSQL)]
    W[独立 Worker] <-->|作业与候选| DB
    W --> A[适配器与引文校验]
    A <-->|本机 HTTP| M[SGLang · DaisyRose]
```

| 组件 | 主要技术与职责 |
| --- | --- |
| 四端应用 | React、TypeScript、Arco Design、Vite。Zod 与 OpenAPI 约束接口 |
| 后端 | FastAPI、SQLAlchemy、PostgreSQL、Alembic。复核授权、版本、幂等和审计 |
| 推理 | Python Worker 按需调用 SGLang。模型不访问业务库，浏览器不直连模型 |

## 快速开始

先用已获仓库读取权限的 GitHub 账号完成本机认证。

```bash
git clone https://github.com/sailtflores400-web/RadLoop.git
cd RadLoop
```

| 模式 | 数据来源 | GPU |
| --- | --- | --- |
| [真实后端](#真实后端) · 推荐首次体验 | FastAPI、临时 PostgreSQL、Worker | 无需 |
| [前端预览](#前端预览) | MSW 模拟接口、浏览器 IndexedDB | 无需 |
| [真实模型](#真实模型) | 真实后端与本机 SGLang | 需准备模型服务 |

### 真实后端

Linux 或 WSL，准备 Python 3.11+、Node.js 24、npm 和可运行 `postgres:16-alpine` 的 Docker。在仓库根目录执行。

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r backend/requirements.txt
(cd frontend && npm ci && npm run build)
python -m scripts.demo --port 18482
```

1. 在交互终端设置 12–64 字符的临时员工共用口令，输入时不会回显。脚本创建独立 PostgreSQL、执行迁移并初始化虚构科室和员工。推理默认关闭。
2. 分标签打开[四端登录页](http://127.0.0.1:18482/)。使用员工登录。医生 `doc` 从「患者管理」新建档案，建立目标并录入签署报告，手动制定计划、登记任务、分派并发布。护士 `nurse` 在「随访任务」签收，管理员 `manager` 查监控。
3. 初始没有患者。用建档时的虚构姓名和号码在注册页获取隔离验证码，再输入档案编号和主管医生从档案页签发的一次性绑定码。照[人工随访 T1](docs/phase2-acceptance.md)完成第一轮。
4. 在终端按 **Ctrl+C** 停止演练并销毁本次临时库。需要保留数据时另按[持久化手册](docs/development.md#c--单人持久化开发)准备开发库。

### 前端预览

只需 Node.js 和 npm。在仓库根目录执行，打开[开发登录页](http://127.0.0.1:15174/)，选择「演示体验」。按 Ctrl+C 退出，虚构数据仍保存在此浏览器和站点。正式构建关闭 Mock。

```bash
(cd frontend && npm ci && npm run dev)
```

### 真实模型

先按真实后端步骤完成依赖安装和构建，结束临时演练。另行准备 GPU、`RadixArk/DaisyRose-27B-NVFP4` 权重及支持结构化输出的本机 SGLang 服务。参阅[模型配置](docs/phase3-final/model.md)和[推理手册](inference/README.md#本机-sglang-适配与验收)。

```bash
curl --fail --max-time 5 http://127.0.0.1:30000/v1/models
```

确认清单中有完全匹配的服务名 `DaisyRose-27B-NVFP4`，再从根目录运行。

```bash
. .venv/bin/activate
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
python -m scripts.demo --config "$CFG" --port 18482
```

重新设置临时口令，在[同一入口](http://127.0.0.1:18482/)按[演示案例](docs/phase3-final/demo.md)签发报告。管理员在「AI 推理中心」核对实际返回。按 Ctrl+C 退出并销毁本次临时库，再执行 `rm -f -- "$CFG"` 清理临时配置。独立模型服务由启动者管理。

## 工程质量与限制

项目仅处理文字报告，不读取 CT 图像作诊断，未验证临床有效性。**请勿输入真实病历、联系方式或日常口令。** 标识检查无法保证任意文本都已脱敏。模型会漏提、误提或把建议归给其他目标，同一输入也可能产生不同结果。

本轮冻结的独立验证组有 24 份虚构原件。24 项有效建议中匹配目标、项目和时间的有 23 项，进一步核对限定语和引文后严格匹配 22 项。17 份含建议的报告有 1 份完全漏提，7 份多建议报告中未观察到部分漏提。关键词也会漏掉同义写法。这组小样本无法推断临床表现。[历史独立验收](docs/phase3-final-acceptance.md)仍为 B 类，限受控演示。

在已激活的后端环境和已安装的前端依赖下，按[测试手册](docs/development.md#d--自动化隔离测试)准备 Playwright Chromium 和系统库，再运行以下检查。

```bash
sh scripts/check.sh full
sh scripts/check.sh browser
```

[GitHub Actions](.github/workflows/radloop.yml)对 PR 和 main 运行后端、推理离线测试、接口、前端、构建与冒烟。手动勾选 `browsers` 可加跑 Mock、人工、受控提供方和模型故障场景。真实模型在本机另行验证。

## 开发文档

| 入口 | 内容 |
| --- | --- |
| [业务权限](docs/business.md) · [标准案例](docs/phase2-acceptance.md) | 角色、责任、原件、回执和结案 |
| [工程架构](docs/architecture.md) · [数据关系](docs/database.md) · [OpenAPI](frontend/contracts/openapi.yaml) | 页面、服务和事务边界 |
| [开发手册](docs/development.md) · [团队基线](docs/team/README.md) · [协作规则](AGENTS.md) | 运行、测试和交接 |
| [推理契约](inference/README.md) · [实机联调](docs/phase3.md) · [工程审计](docs/engineering-audit.md) | 提供方、评测与已知风险 |

RadLoop 是 Zero-to-SGLang Hackathon 项目。分发时保留[上游 MIT 许可](LICENSE.md)、[前端 MIT 许可](frontend/LICENSE)及[第三方声明](frontend/public/licenses/README.txt)。
