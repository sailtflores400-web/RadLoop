# 前端二次开发地图

[Arco Enterprise Admin](https://github.com/snzhange/arco-enterprise-admin) 的 GitHub 快照 0fec2ff40c379c410b0c7501a45054fae3efaa34 为工程来源。上游 MIT 声明见 frontend/LICENSE。原版归档 SHA-256 为 86a2e9f6bc8b83bd386a110cc7e418870e93c78f2227cf3b237dc3e9bc6f1e80。仅保留一个应用、一个包管理锁、一个身份来源。上游的主题、布局、菜单、路由匹配、按需加载、错误恢复、页面与表单组件、测试基础和工作台组织方式在现有工程中可直接继续开发。应用保留影迹的登录及患者布局，替换示例业务和登录。没有启用模板的模拟登录、MSW、Java 请求生成层或内容营销示例。

## 修改入口

| 目标 | 在 frontend/src 中修改 | 主改 |
|---|---|---|
| 路由与导航 | app/route-manifest.tsx、app/routes.tsx、app/i18n/messages.ts | 1 |
| 布局、折叠、主题、设置 | components/AppLayout.tsx、components/SettingsDrawer.tsx、app/settings、radloop.css | 1 |
| 请求、会话与缓存 | app/api.ts、session.tsx、queries.ts（均在 app/） | 1 |
| 登录与患者 | features/access、features/patient、layouts/Layouts.tsx | 1 |
| 类型 | api/contracts.ts 由 1 号维护，api/schema.d.ts 由 2 号生成 | 1、2 |
| 医护首页 | pages/DashboardPage.tsx，统计只基于当前可见未关闭事项 | 4 |
| 查询与原文 | pages/SearchTablePage.tsx、ReviewPage.tsx、StaffData.tsx、features/staff/status.ts | 4 |
| 服务状态与身份 | pages/AdminPage.tsx。管理员仅查 API 就绪，账号页只读 | 4 |

加一页时，4 号在 pages 下写业务，复用 components/page 下的 PageContainer、components/data 下的 QueryForm、DataTable、DetailPanel 和 components/form/CrudDrawer。1 号在 route-manifest 注册组件和分组、在 messages 补菜单文字，更新 permissions.test.ts。权限范围由 2 号维护。当前 HashRouter 以 #/staff/角色 为根，后接 /tasks、/review、/account。管理员没有前两个路径。患者登录 #/login/patient，绑定及计划 #/patient。页面只接收服务端会话分配的角色。

按 Fastro 登录结果切换查询上下文。Cookie 与 CSRF 走同源代理。禁止缓存病历到浏览器持久存储，禁止拼接原文到 URL。写入失败需核查结果后重试。403、409 丢弃陈旧操作视图。多身份测试用独立浏览器上下文。当前清单按授权摘要前端分页，文档按事项和版本加载；尚无跨标签实时注销广播。

API 改动由 2 号复核运行服务并更新 docs/team/openapi-v3.9.json（名称沿用契约基线）。在 frontend 执行 pnpm run api:generate，再从根执行 bash scripts/radloop.sh build 和 check。禁止手改生成类型。OpenAPI 工具要求 TypeScript 5，故使用 5.9.3。裁掉上游 Orval、文档生成等非运行依赖后，保留严格安装检查。

在 frontend 中使用 pnpm test 运行组件、权限和工具测试。没有对应全局版本时用 npx --yes pnpm@8.15.9 test。全流程见根 README。前端不能独立代替 Fastro 作出医疗决定。
