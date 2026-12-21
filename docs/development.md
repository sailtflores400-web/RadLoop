# 本地运行手册

从各自的克隆根目录执行。区分五种模式，切换模式请先结束上一轮，再使用独立浏览器上下文。只处理虚构资料。

## B · 临时隔离演练

从包含本次改动的仓库根目录开始。验收脚本使用 Linux/POSIX、Python 3.11+、Node.js 与 npm、Docker 的 `postgres:16-alpine`。Web 依赖的版本要求见模式 A。只有全新环境才需要先执行

```bash
python -m venv .venv
. .venv/bin/activate
python -m pip install -r backend/requirements.txt
(cd frontend && npm ci)
```

已有环境可直接启动

```bash
. .venv/bin/activate
(cd frontend && npm run build)
python -m scripts.demo --port 18182
```

终端不回显地设置一次性隔离员工共用口令，12–64 字符，不要写入配置或命令行。访问 [四端入口](http://127.0.0.1:18182/)、[就绪检查](http://127.0.0.1:18182/ready) 或 [实际 OpenAPI](http://127.0.0.1:18182/openapi.json)。可另选空闲回环端口。脚本独占端口，启动临时库并迁移、初始化虚构科室与人员，随后启动 API 和 Worker。无患者或计划预置。按 Ctrl+C 结束并销毁**本次**临时库，数据不跨两次演练保留。不要把演练脚本当作部署或备份工具。服务重启保留同库记录见 T6。

第三阶段的[真实模型配置与独立评测](../inference/README.md#本机-sglang-适配与验收)和[四端演练](phase3.md)复用本脚本。可在 `--browser` 后加 `--chrome /path/to/chrome` 打开可见窗口，`--unavailable` 使用独占未监听端口验证故障回退。

可见 Chrome 需要图形会话和完整的浏览器运行库。本轮在 Ubuntu WSLg 使用 Chrome 159、`libasound2t64`、`libnspr4` 和 `libnss3` 等依赖。优先使用已就绪的系统环境。若在用户目录准备依赖，保留配套的 NSS 动态组件及校验文件，包括 `libsoftokn3` 和 `libfreeblpriv3`，按需为当前进程设置 `LD_LIBRARY_PATH`。只复制 `ldd` 显示缺少的直接依赖可能导致首次导航因 NSS 初始化失败而退出。先实际打开本机登录页。源码包不含 Chrome、运行库或权重。

换模式前先停止当前演练。完全停 Worker 可用 `python -m scripts.demo --no-worker`。显式测试推理用 `python -m scripts.demo --config inference/examples/fixture.toml`。只有服务端能选提供方。默认启动 Worker 记录心跳而推理未配置，可在管理员「系统监控」查看。

|登录页|本机虚构身份|获取方式|
|---|---|---|
|员工|管理员 `manager`，甲乙医生 `doc`、`docb`，甲乙护士 `nurse`、`nurseb`|[临时入口](../scripts/demo.py)迁移后用 [initialize](../backend/bootstrap.py) 建虚构影像科、两名协调医生和两名值守护士，使用操作者刚设置的临时口令|
|患者|见 [T1](phase2-acceptance.md)|注册页用虚构号码获取本地隔离码。主管另行签发一次性凭据，核对档案后私下交付。再次短信登录保留已核验绑定|

浏览器不要复用日常登录资料。关闭前端页面不会停止服务。脚本使用 [临时 PostgreSQL](../scripts/isolate.py) 的随机回环端口、内存数据目录和自动移除容器。SIGTERM 或交互中断会结束子进程并停止自己的容器。意外断电后先核实归属，禁止清理全部容器或卷。

### 核对人员、导入和运行状态

- 管理员在「科室管理」按当前资格选择协调医生和值守护士。角色范围和管理员策略只读。医护承接条件与协调、值守附加权限见 [身份契约](../frontend/src/contracts/access.ts) 的 `staffRequirements`，生成 OpenAPI 后由服务端复用。角色收权后，原名单可能仍有失效成员。按姓名和账号核对，移除失效成员并安排接替，或恢复所需权限后重新核对。保存时仍以服务端当前授权和责任为准。
- 本科室换岗保留个人授权和撤销项，实际生效范围受当前身份限制。恢复原身份前请核对旧配置。打开「权限分配」时先核对账号，移除不适用项后再保存。调科则清空原个人授权、撤销项和额外科室管理范围。协调或值守资格本身不授予患者档案阅读权。
- 医生在「数据管理」查看本人失败记录。首批从第一条数据开始计数，表头和空行不计，带引号的跨行正文算一条。重试沿用原内容，子批次仅包含失败记录并重新编号。格式错误请只更正失败记录后重新导入。已重试的父批次不再提供重试入口。管理员只能看脱敏批次概况。
- 在「AI 推理中心」对照模型清单、匹配的 Worker 心跳和最近一次生成结果。推理关闭或未配置时显示「未启用」。清单可达但近五分钟无完成记录时显示「待验证」，保留最近失败的提示。清单已核实但最近生成超时显示「异常」。开启推理后没有匹配的在线 Worker、清单不可达或模型不符时显示「不可用」。监控不发送测试生成请求。

### 复核候选、空提取和失败

第四阶段可按[核查与执行](phase4-followup.md)验证同一份报告的多项建议、跨轮次查证、护士交接和患者多任务选择。医生用 `GET /reports/{id}?includeReview=1` 查看授权内的本版对照。省略可选参数时仍使用普通详情，非医生请求扩展详情会被拒绝。不要把高亮或已登记的数量当成完整性判断。

在有 Worker 的隔离库签署原始报告。用可控提供方返回合法空结果，再签署 5 份其他报告。主管医生重新登录，从待办页打开「未提取到候选的报告」，按原编号查询并核对原文。检查项目和时间由医生填写。核对前后应没有新增决定，确认计划后才增加本版决定，登记和发布各自独立。更正后旧作业留在历史，新版不沿用原决定。转交主管后，旧主管无权继续查看。不可用场景使用「处理失败的报告」检查人工路径。

从「待办事项」或「AI 智能核查」打开「已提取候选的报告」。按检查项目或部位查原文，打开「核对原文」逐项检查。候选数包含讨论意见。即使已有一项任务，仍需留意其他目标或同一目标的不同建议。关键词只按字面匹配，漏掉同义写法时清空关键词逐份查。浏览器后退或原件页「返回列表」短期恢复本页已提交的条件和页码，重新查询授权内的数据。页面刷新、会话或权限变化后不依赖这些临时条件。

正式接口 `GET /audit-jobs` 可选 `reportResult=EMPTY`、`LOCATED` 或 `FAILED`，仅此时支持 `keyword`。按姓名、编号或当前版本原文检索，不搜索会诊引用的父版。成功过滤的报告返回 `report.candidateCount`，列表不传回正文或候选明细。先按当前原件或会诊的完整输入取最近一次作业，再按结果和作业提交时间分页。原件更正后，引用旧版的会诊作业也不进入筛选。只有当前主管且具备相应权限才能看到报告和直接引用该版的计划摘要。没有整份报告已核实的推断，也没有新增强制待办。第一阶段 Mock 没有真实作业结果，保留原入口。

## A · 第一阶段隔离回归
只跑第一阶段需要 Node.js 和 npm。推荐 Node.js 24 与 npm 11。按锁定依赖的引擎要求，使用 Node.js 20.19+（20 系列）、22.13+（22 系列）或 24 及以上。已有依赖跳过 npm ci。

```bash
cd frontend
npm ci
npm run dev
```

在支持 Service Worker 与 IndexedDB 的浏览器中打开 [本地登录页](http://127.0.0.1:15174/)。默认端口被占用时可用 `npm run dev -- --port 15177`，访问 [备用地址](http://127.0.0.1:15177/)。后续 npm 命令都在 `frontend/` 中运行。

### 第一阶段演示入口

前端开发服务器按 Ctrl+C 停止，浏览器数据继续保留。在开发登录页选择演示身份。以下仅为 IndexedDB 隔离环境，账号和数据均不与真实 API 共用。

| 身份 | 演示账号 | 主要操作 |
| --- | --- | --- |
| 医生 | `chen` 陈医生 | 维护病例单、发布与更正、人工登记、核查证据、复核结果 |
| 护士 | `li` 李护士、`zhou` 周护士 | 签收与交接、协调预约和改期、回访、核对材料并递交 |
| 患者 | 页面内的虚构林女士和模拟验证码 | 注册和绑定、查看已发布资料、确认接收、上传报告、反馈 |
| 管理员 | `admin` | 员工、科室、权限、审计、运行设置与演示数据管理 |

- 第一阶段的模拟绑定允许多个账号关联同一档案。真实服务对双方分别限制为最多一份有效绑定。
- 可在同一浏览器同一地址下分标签页登录，也可退出后切换身份。首次模拟请求会用 [虚构种子](../frontend/src/mocks/fixtures/seed.ts) 初始化 IndexedDB 的 `radloop-phase1`，保存业务记录、模拟凭据与附件。会话按标签页存储。换浏览器或端口会使用另一份数据。
- 需重新演示时，用管理员的「数据管理」输入 `RESET` 并确认。此操作会清除当前来源的演示新增记录、账号和附件并恢复初始案例。

### 跑通一轮随访

1. 陈医生为林女士新建病例单，关联 R1 与 M1，填写意见并发布。患者确认接收。
2. 医生在 AI 智能核查中启动核查，对「疑似漏登」确认登记并分派李护士。也可关闭 AI，在随访管理中人工登记并完成整轮。
3. 李护士签收，预约 2026 年 9 月 10 日。患者申请改到 9 月 12 日，护士批准。主案例采用历史日期，到期后会显示逾期。
4. 患者上传 R2，护士核对递交。医生要求补证后，患者上传 S1，护士复核递交。医生重新核查并勾选 S1 完成本轮。2027 年 3 月的建议独立审核。全范围核查含台账不可用等模拟失败场景。

### Mock 与真实 HTTP

开发模式按 [开发默认配置](../frontend/.env.development) 启用 MSW，请求基址为 `/api/v1`。恢复演示时，可在 `.env.development.local` 设置 `VITE_ENABLE_MOCK=true` 和 `VITE_API_BASE_URL=/api/v1` 后重启。请勿把密钥放入 `VITE_*` 变量。

第二阶段验收使用上文的 npm run build 与 scripts.demo，无需更改本地环境文件。同源 /api/v1 仅使用 Authorization Bearer，服务端不接受 Cookie 自动授权。构建强制关闭 Mock，排除模拟业务、演示入口和 MSW Worker。服务中断时页面报告失败。

## C · 单人持久化开发

**当前缺口**。没有统一的长期开发启动、恢复和备份命令。这是 2 号优先核查的交付缺口。下面只组合现有入口，使用自己全新的 Docker 卷、隔离身份和本机回环访问，限定虚构数据。适用于开发重启试验，未覆盖生产部署、医院账号、备份恢复或密钥分发。不能使用日常库，即使它也叫 `radloop_test`。正常开发建议先做 B。

在新的 Bash 终端执行，保持同一 shell，关闭命令回显。以下各块遇到错误即停止，排除原因再继续。准备同模式 B，使用已有的 Docker 和 PostgreSQL 16 Alpine 镜像。先确认前端已构建。**仅首次**创建一个由 Docker 随机命名、带用途标签的新卷。单独保存卷名以便下次使用，不能把卷名或运行配置提交到仓库。

```bash
. .venv/bin/activate
(cd frontend && npm run build)
RL_VOL=$(docker volume create --label radloop.purpose=phase2-personal)
printf '仅本机记录卷名 %s\n' "$RL_VOL"
```

**每次启动数据库**。重新打开终端时先激活环境，`read -r -p '本人的卷名 ' RL_VOL` 恢复原卷名。先核对自己的记录，不要猜其他人的卷。选择只供该库使用的随机强口令，保存在个人密码管理器中，重启要用同一个值。Docker 的运行中容器环境可被 Docker 管理者查看，限定个人开发机，禁止输出完整 inspect、环境或连接字符串。应用通过 libpq 的 PGPASSWORD 取值。

```bash
set +x
rl_start_personal_db() {
  test -n "$RL_VOL" || return 1
  test "$(docker volume inspect -f '{{index .Labels "radloop.purpose"}}' "$RL_VOL")" = phase2-personal || return 1
  test -z "$(docker ps -aq --filter "volume=$RL_VOL")" || return 1
  read -rs -p '本机独立开发库口令 ' PGPASSWORD || return 1
  printf '\n'
  test "${#PGPASSWORD}" -ge 16 || return 1
  export PGPASSWORD
  RL_DB=$(POSTGRES_PASSWORD="$PGPASSWORD" docker run --detach --rm \
    --env POSTGRES_PASSWORD --env POSTGRES_DB=radloop_test \
    --mount "type=volume,source=$RL_VOL,target=/var/lib/postgresql/data" \
    --publish 127.0.0.1::5432 postgres:16-alpine) || return 1
  RL_PORT=$(docker port "$RL_DB" 5432/tcp) || return 1
  export RADLOOP_DATABASE_URL="postgresql+psycopg://postgres@127.0.0.1:${RL_PORT##*:}/radloop_test"
  export RADLOOP_ISOLATED=1
  unset RADLOOP_INFERENCE_CONFIG RADLOOP_TEST_RAISE
  for attempt in {1..60}; do
    if docker exec "$RL_DB" pg_isready -q -h 127.0.0.1 -U postgres -d radloop_test; then
      return 0
    fi
    sleep 1
  done
  return 1
}
rl_start_personal_db && echo '仅此开发库已接受连接'
```

确认上条成功，再检查迁移。首次对新卷运行 `python -m alembic upgrade head`。重新启动用 `python -m alembic current` 和 `python -m alembic heads` 比对。旧卷需先核对来源、备份和[迁移风险](database.md)再升级，不能跳过就绪检查。应用需要数据库 head 与本地唯一 head 一致。

**只在首次新库升级后初始化**。在可隐藏输入的交互终端设置独立的虚构员工口令，与数据库口令分开。后续重启跳过此块。函数在已有设置时拒绝重复初始化。

```bash
python - <<'PY'
import getpass, warnings
from backend.bootstrap import initialize
warnings.simplefilter("error", getpass.GetPassWarning)
secret = getpass.getpass("本机虚构员工口令（12–64 字符） ")
if not 12 <= len(secret) <= 64:
    raise SystemExit("口令长度不合要求")
initialize([(login, name, role, secret, duty) for login, name, role, duty in [
    ("manager", "虚构管理员", "ADMIN", ""),
    ("doc", "虚构甲医生", "DOCTOR", "manager"),
    ("docb", "虚构乙医生", "DOCTOR", "manager"),
    ("nurse", "虚构甲护士", "NURSE", "duty"),
    ("nurseb", "虚构乙护士", "NURSE", "duty"),
]])
PY
```

**启动应用**。确保 18183 空闲。默认未配置推理。显式测试时先执行 `export RADLOOP_INFERENCE_CONFIG="$PWD/inference/examples/fixture.toml"`，API 与 Worker 必须使用同一份配置。完全关闭 Worker 可省略首行。无需另起 Vite。

```bash
python -m backend.worker & RL_WORKER=$!
python -m backend.server --port 18183
```

访问 [四端](http://127.0.0.1:18183/)、[就绪](http://127.0.0.1:18183/ready)、[契约](http://127.0.0.1:18183/openapi.json)。仅 API 可加 `--api-only`。首次按 T1 的业务步骤办理（沿用 18183，不启动 scripts.demo），记下虚构档案号、发布和接收状态。Ctrl+C 停止前台 API。用 `jobs -l` 核实本终端的 Worker 后停止它。没启动时跳过首行。数据库只用刚创建的容器 ID 停止。

```bash
kill -TERM "$RL_WORKER" && wait "$RL_WORKER"
docker stop "$RL_DB"
unset RL_WORKER RL_DB RL_PORT PGPASSWORD RADLOOP_DATABASE_URL RADLOOP_ISOLATED RADLOOP_INFERENCE_CONFIG
```

容器退出后移除，显式挂载的卷保留。重复“每次启动数据库”、核对版次和“启动应用”，不重复初始化。重新登录后核查同一档案、决定、任务及旧回执，监控应出现新心跳。数据库连接失败时先核对卷、口令和新映射端口。绝不以重建库消除错误。停止后保留卷。销毁属于单独的数据处理决定，先确认归属、备份和授权，不在本手册自动删除。

## D · 自动化隔离测试

沿用模式 B 的依赖准备，激活 Python 环境，从根目录运行[检查入口](../scripts/check.sh)。[conftest](../backend/tests/conftest.py) 通过 Docker 启动临时 PostgreSQL 16，创建已迁移的模板库和逐用例隔离副本，使用随机虚构口令。无需另起数据库、API 或模型。正式回归先确认 Docker 可用，浏览器步骤还需以下 Chromium 依赖。

|在根目录执行|实际覆盖|
|---|---|
|`sh scripts/check.sh quick`|Ruff 检查和格式、推理离线单测、前端架构与 OpenAPI、类型和普通单测。无需 Docker|
|`sh scripts/check.sh backend`|Ruff、冻结证据、`python -B -m pytest -q --tb=short backend/tests inference/tests --api-coverage`，含迁移、真实 API 与 Worker|
|`sh scripts/check.sh frontend`|架构和 OpenAPI、普通及契约单测、含类型检查的正式构建、生产冒烟|
|`sh scripts/check.sh full`|按序运行 backend 和 frontend，出错即停|
|`sh scripts/check.sh browser`|在生产构建后执行 Mock、关闭推理、受控提供方、模型不可达四组浏览器回归|
|`python -B -m scripts.handoff --standalone`|在 Git 工作区检查交接清单、独立推理、离线重放及错误退出码。去掉 `--standalone` 补测真实 API 和 Worker 与本地协议替身的联调|

以下 npm 命令均在 frontend 目录执行，可单独定位失败。

首次运行浏览器测试需安装与锁定 Playwright 匹配的 Chromium。在受支持的 Linux 主机上可运行 `npx playwright install --with-deps chromium` 安装系统库和浏览器，安装系统库可能需要管理员权限。已有系统库或其他平台可用 `npx playwright install chromium`。仅运行无头测试可用 `npx playwright install --only-shell chromium`。浏览器缓存与本机 `.local/` 运行库不入库。

```bash
npm run check
npm run typecheck
npm test
npm run test:contract
npm run build
npm run test:production
npm run e2e
```

- `check` 校验分层依赖、Service 覆盖、当前契约生成值与 YAML 的字节一致性，以及 OpenAPI 有效性。修改接口或 Schema 后运行 `npm run contract`，审查生成差异并一并交付。检查本身不改文件，也不依赖旧 HEAD。
- `npm test` 运行 Vitest。`test:contract` 要求第一阶段 119 项操作覆盖通过校验的模拟 HTTP 交互。真实服务 145 项由后端的 --api-coverage 分开核验。
- `build` 包含类型检查。`test:production` 用临时端口验证构建后的 HTTP 登录、无演示入口、无模拟注册和接口不可用提示。
- `e2e` 自行启动独立的 15176（Mock）和 15175（HTTP）服务，19741 应保持空闲以测试连接失败。无需启动 15174。五种尺寸的登录及四端截图保存在 `frontend/test-results/`，仅供本地验收。

构建完成后回到仓库根运行以下真实后端浏览器场景。各自独占随机端口、从空库开始、只运行本模式用例，其余模式用例显示跳过。可见窗口、真实模型与固定文本命令见[本轮演示手册](phase3-final/demo.md)。`python -B -m scripts.verify_acceptance` 可在装好后端依赖后离线核对冻结引文、请求摘要、决定记录和清单。

```bash
python -m scripts.demo --browser --no-worker
python -m scripts.demo --browser --config inference/examples/fixture.toml
python -m scripts.demo --browser --unavailable
```

### 登记与附件回归

在上述隔离环境中运行 `python -B -m pytest -q backend/tests/test_material_recovery.py backend/tests/test_attachment_references.py`。前者覆盖任务与检查不匹配、并发补交和未结反馈，后者在临时库构造历史引用，验证缺少正向关联时的保护。切勿在已有业务库构造这些状态。

运行完整 `sh scripts/check.sh browser` 时，人工模式还要核对多份原件选择、反馈与答复、本地预览、取消和部分成功后重试。检查请求时区分选择、上传、业务提交三步，成功上传只代表暂存。见[登记差异与附件重试](phase4-followup.md#登记差异与附件重试)。

### 持续集成

[RadLoop 工作流](../.github/workflows/radloop.yml) 面向所有 PR、推送到 `main`、`feature/phase2-backend`、`feature/phase3-sglang` 和手动触发。按事件和 PR 号或分支取消旧任务。不配置路径过滤。两个只读作业在 Ubuntu 24.04 并行运行，缓存按依赖声明和锁文件失效。

- `backend` 使用 Python 3.11，安装后端依赖（已包含推理）后执行 `python -m pip check`、backend 检查与独立交接，限时 30 分钟。Docker 自行分配回环端口，无需 Actions 另配数据库服务。
- `frontend` 使用 Node 24、`npm ci` 及 `npx playwright install --with-deps --only-shell chromium`，执行 frontend 检查，限时 25 分钟。手动选择 `browsers` 时复用该构建并增加 Python 依赖和 browser 检查。普通推送和 PR 只跑生产冒烟浏览器。可见 Chrome、GPU 和 v7 实测保留在本机。
- 首次获准推送后核实仓库的 Actions 策略、固定的 action 版本、实际分支与 PR 触发、Docker 镜像、依赖缓存、Chromium 系统库、两项检查名称与耗时。在默认分支包含工作流后另试手动入口。先读失败步骤和首个断言，保留失败原因、发现数和选择性跳过，勿上传含会话或页面内容的产物。参阅 [GitHub 工作流语法](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax) 和 [Playwright CI](https://playwright.dev/docs/ci)。

### 交接和独立复现

在 Git 工作区先审阅 `git status --short -uall` 和忽略项。交接会带上工作树中的已跟踪内容及允许的新增源码。新增脚本、配置示例、测试资料与文档需核对 [manifest](../scripts/handoff.py) 和 [交接测试](../backend/tests/test_delivery.py)。核实排除提示和敏感信息后，仅压缩交接生成的全新目录。下面用 Linux 的 `mktemp`、`sha256sum` 和 Python 标准库生成一份独立交付。

```bash
out=$(mktemp -d) &&
python -B -m scripts.handoff --destination "$out/RadLoop-Phase3" &&
(
  cd "$out" &&
  (cd RadLoop-Phase3 && find . -type f -print0 | sort -z | xargs -0 sha256sum) > source.files.sha256 &&
  python -B -m zipfile -c source.zip RadLoop-Phase3 &&
  sha256sum source.zip source.files.sha256 > source.sha256 &&
  printf '%s\n' "$out"
)
```

接收时先用可信来源给出的摘要核对 ZIP 和清单。在包所在目录执行以下命令，替换为随包实际文件名。无需 Git。先在源码外准备 Python 环境，交接验证完成后再安装前端依赖。脚本检查执行前后的文件内容一致性，源码完整性由随包清单核实。

```bash
sha256sum -c source.sha256 &&
dest=$(mktemp -d) &&
python -B -m zipfile -e source.zip "$dest" &&
manifest="$PWD/source.files.sha256" &&
cd "$dest/RadLoop-Phase3" &&
sha256sum --quiet -c "$manifest" &&
python -m venv "$dest/venv" &&
. "$dest/venv/bin/activate" &&
python -m pip install -r backend/requirements.txt &&
python -B -m scripts.handoff --verify-copy &&
(cd frontend && npm ci) &&
sh scripts/check.sh full
```

## E · 独立推理

从[3 号入口](../inference/README.md)运行 `sh inference/check.sh`，只需 Python 及 Pydantic 依赖。独立命令不启动业务库、API、前端、Worker 或真实模型。测试会自行开关回环 HTTP 服务。CLI 退出即结束，默认不保存输入。
