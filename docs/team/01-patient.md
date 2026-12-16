# 1 号 · 入口、患者与独立复现

先读 docs/access.md、docs/patient.md、frontend/src/main.tsx、frontend/src/app/api.ts 和 tests/integration/browser.py。目录所有权见 [协作表](README.md)。

| 时点 | 实际交付 |
|---|---|
| D1 | 验证患者登录和回执，不再拆入口。先补两个独立患者上下文的测试，覆盖未发布空列表、解绑后读不到旧计划、旧响应迟到和刷新。用 features/patient 和已有 useSession、useRead 实现所需页面状态。 |
| 首次交接 | 给 4 号共享查询与错误处理样例，给 2 号自助开户与绑定字段。同步浏览器回归结果。 |
| D2 | 接 2 号患者开户与核验，模拟收件箱须显式标注。区分解绑、无计划、内部待审与服务失败。 |
| D3 | 验发布、当前版本回执、改期意向与外院材料进度。用第二个患者及旧窗口复核隔离，不能让意向改写预约。 |
| D4–D5 | 确认本轮关闭与下一轮未发布的显示边界，独立重建、断网试跑、整理未过项及提交证据。 |

**验收范围**　R01–R13、P01–P10、UI01–UI10、Q03、Q06，与 [复查分工](verification.md) 对照。每次至少给一项正例、一项反例及持久化或界面证据。只登记真正验证的编号。

**并行推进**　后端尚未支持开户时，先完成已预置患者的端到端路径。缺的接口用测试替身验证组件，禁止上线模拟登录。

## 可复制的首条 Codex 指令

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
