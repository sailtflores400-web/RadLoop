# RadLoop（影迹）

**V4.0.0 Phase 1 · 医疗影像随访协作前端**

影迹串联影像报告、病例单发布、随访计划、预约、证据补充和结果回执。第一阶段完成前端和产品业务设计，四种身份可以在同一浏览器内协作演示。

> 医疗数据、身份认证、业务服务与 AI 核查均为本地模拟。尚未与真实 FastAPI、PostgreSQL、Worker 或 SGLang 联调。仅供虚构案例演示和工程验收，不可用于临床决策或存放真实医疗资料。请勿输入真实密码、手机号或患者信息。

## 启动

需要 Git、Node.js 和 npm。推荐 Node.js 24 与 npm 11。按锁定依赖的引擎要求，使用 Node.js 20.19+（20 系列）、22.13+（22 系列）或 24 及以上。无需 Python、Conda 或旧版工程。先确认当前账号能访问私有仓库，选择尚不存在的克隆目录。

```bash
git clone --branch main https://github.com/sailtflores400-web/RadLoop.git RadLoop-v4
cd RadLoop-v4/frontend
npm ci
npm run dev
```

在支持 Service Worker 与 IndexedDB 的浏览器中打开 [本地登录页](http://127.0.0.1:15174/)。默认端口被占用时可用 `npm run dev -- --port 15177`，访问 [备用地址](http://127.0.0.1:15177/)。后续 npm 命令都在 `frontend/` 中运行。

## 四端演示

展开登录页的「演示体验」可直接切换到以下虚构角色。员工本地演示密码均为 `Radloop8`，另有双身份员工 `zhao`。这些凭据仅适用于 Mock，严禁作为生产默认凭据。

| 身份 | 演示账号 | 主要操作 |
| --- | --- | --- |
| 医生 | `chen` 陈医生 | 维护病例单、发布与更正、人工登记、核查证据、复核结果 |
| 护士 | `li` 李护士、`zhou` 周护士 | 签收与交接、协调预约和改期、回访、核对材料并递交 |
| 患者 | `13800000001` 林女士，使用页面显示的模拟验证码 | 注册和绑定、查看已发布资料、确认接收、上传报告、反馈 |
| 管理员 | `admin` | 员工、科室、权限、审计、运行设置与演示数据管理 |

- 演示注册可使用虚构号码 `13900000001`、林女士、档案 `RL-10001` 和绑定码 `RL2026`。模拟环境允许验证后把另一账号绑定到同一虚构档案。
- 可在同一浏览器同一地址下分标签页登录，也可退出后切换身份。首次模拟请求会用 [虚构种子](frontend/src/mocks/fixtures/seed.ts) 初始化 IndexedDB 的 `radloop-phase1`，保存业务记录、模拟凭据与附件。会话按标签页存储。换浏览器或端口会使用另一份数据。
- 需重新演示时，用管理员的「数据管理」输入 `RESET` 并确认。此操作会清除当前来源的演示新增记录、账号和附件并恢复初始案例。

### 跑通一轮随访

1. 陈医生为林女士新建病例单，关联 R1 与 M1，填写意见并发布。患者确认接收。
2. 医生在 AI 智能核查中启动核查，对「疑似漏登」确认登记并分派李护士。也可关闭 AI，在随访管理中人工登记并完成整轮。
3. 李护士签收，预约 2026 年 9 月 10 日。患者申请改到 9 月 12 日，护士批准。主案例采用历史日期，到期后会显示逾期。
4. 患者上传 R2，护士核对递交。医生要求补证后，患者上传 S1，护士复核递交。医生重新核查并勾选 S1 完成本轮。2027 年 3 月的建议独立审核。全范围核查含台账不可用等模拟失败场景。

## Mock 与真实 HTTP

开发模式按 [开发默认配置](frontend/.env.development) 启用 MSW，请求基址为 `/api/v1`。恢复演示时，可在 `.env.development.local` 设置 `VITE_ENABLE_MOCK=true` 和 `VITE_API_BASE_URL=/api/v1` 后重启。请勿把密钥放入 `VITE_*` 变量。

切换到 HTTP 时，参考 [.env.example](frontend/.env.example) 新建或编辑 `frontend/.env.development.local`，重启开发服务。

```dotenv
VITE_ENABLE_MOCK=false
VITE_API_BASE_URL=http://127.0.0.1:8000/api/v1
```

示例地址仅供配置。跨域接口需允许开发源、Authorization、Content-Type 与 Idempotency-Key。没有可用 API 时登录会报告服务不可用。`npm run build` 强制关闭 Mock，默认请求同源 `/api/v1`，排除 Mock 业务模块、演示入口和 Worker 文件。

## 技术栈和第二阶段接管入口

React 18、TypeScript 严格模式、Vite 7、Arco Design React、React Router、TanStack Query、Zustand、Axios、Zod、ECharts、MSW 和 IndexedDB（idb）。主题样式位于 [theme.css](frontend/src/styles/theme.css)，简体中文字体随依赖本地构建。

| 位置 | 内容与接管要点 |
| --- | --- |
| [frontend/src/pages](frontend/src/pages)、[router](frontend/src/router)、[layouts](frontend/src/layouts) | 登录注册、身份路由、四端页面与布局 |
| [frontend/src/api](frontend/src/api)、[services](frontend/src/services) | 统一 HTTP、错误、幂等键、23 个业务 Service。调用方通过 Service 访问 API |
| [frontend/contracts/openapi.yaml](frontend/contracts/openapi.yaml) | OpenAPI 3.1，119 项操作。API 版本为 1.0.0。标有 `x-mock-only` 的 3 项仅用于演示 |
| [frontend/src/contracts](frontend/src/contracts) | TypeScript 业务对象与可执行 Zod Schema。`api.ts` 定义命令，`access.ts`、`rules.ts` 定义权限和条件，`clinical.ts`、`audit.ts`、`operations.ts` 定义状态、关联与核查结果 |
| [frontend/src/mocks/repositories](frontend/src/mocks/repositories) | `schema.ts` 表达实体关系，`identity.ts` 处理身份映射，`store.ts` 实现模拟事务与快照 |
| [frontend/src/mocks/handlers/dispatch.ts](frontend/src/mocks/handlers/dispatch.ts)、[domain](frontend/src/mocks/domain) | 鉴权、命令分派、幂等、版本冲突、报告及证据、通知与审计。`inference.ts` 按规则和经过时间模拟推理进度 |
| [frontend/tests/unit](frontend/tests/unit)、[tests/e2e](frontend/tests/e2e) | 业务不变量、HTTP 契约、四端协同、权限和人工闭环。重点保留 `coordination.spec.ts`、`workflow.spec.ts`、`clinical.spec.ts` |
| [frontend/public](frontend/public)、[scripts](frontend/scripts) | 品牌 Logo、MSW Worker、第三方声明、契约生成、架构与生产检查 |

后端应在事务内校验身份、数据范围和 `expectedVersion`，原子更新关联对象、通知、审计与幂等结果。相同幂等键需校验请求指纹，冲突返回 409。保持有效计划、执行任务、当前责任与有效预约的唯一性，保留历史文档版本和发布回执。推理任务应锁定提交时的报告版本，证据应能追溯至对应版本，医生作最终确认。关闭 AI 后仍需支持完整人工随访。

## 工程验证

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

- `check` 校验分层依赖、Service 覆盖和契约同步。修改接口或 Schema 后运行 `npm run contract`，审查生成的 YAML 差异。
- `npm test` 运行 Vitest。`test:contract` 再运行该套用例，并要求每项操作有通过导出契约验证的成功模拟 HTTP 交互。
- `build` 包含类型检查。`test:production` 用临时端口验证构建后的 HTTP 登录、无演示入口、无模拟注册和接口不可用提示。
- `e2e` 自行启动独立的 15176（Mock）和 15175（HTTP）服务，19741 应保持空闲以测试连接失败。无需启动 15174。五种尺寸的登录及四端截图保存在 `frontend/test-results/`，仅供本地验收。

## 团队协作与路线

四人各用独立克隆。旧目录有未提交修改时保留原目录，另选空闲目录按上文克隆。先独立保存和审查旧改动，需要的部分再逐项移植。避免把旧工程整体合回 main。

从干净的 `main` 执行 `git pull --ff-only origin main`，再用 `git switch -c feat/backend-auth` 等命令按模块开分支。按业务模块提交并测试，发起 PR，审查和检查通过后合入 main。其他成员切回干净的 main 并快进同步。示例分支名仅供第二阶段参考。

1. 前端与产品业务设计（已完成）
2. 真实数据库、认证权限与 FastAPI 后端
3. Worker、SGLang 与 AI 核心功能
4. 全系统联调与测试
5. 部署、性能优化与参赛交付

旧主线可通过 `archive/pre-v4-phase1` 和 `archive-pre-v4-phase1` 查询。保留[原仓库许可证](LICENSE.md)及[第三方资源声明](frontend/public/licenses/README.txt)。
