# 4 号 · 院内核查、责任操作与演示

先读 docs/design.md、docs/visual、frontend/src/pages/ReviewPage.tsx 和 SearchTablePage.tsx。目录所有权见 [协作表](README.md)。

| 时点 | 实际交付 |
|---|---|
| D1 | 从 ReviewPage 的 Evidence 和 useEvidence 开始，先交可定位原句的证据卡。任务筛选和页面容器已就绪。验证两事项互不串文、版本不符时拒绝高亮、缺证和作业失败分开显示。样例只能用于组件测试。 |
| 首次交接 | 交 3 号引用定位和作业字段缺口，交 1 号院内浏览器用例。路由已挂载，新增页面只向 1 号提出契约。 |
| D2 | 负责人提交新报告并轮询，医生在独立窗口打开对应版本。负责人只显示许可的作业摘要。 |
| D3 | 接无预约和有预约补登记、分派、签收、拒绝及接收交接，旧窗口被拒后清除过时操作。护士 Inbox 放 staff。 |
| D4–D5 | 展示补充更正、医生审核、下一轮独立待审。完成窄屏及失败回归，准备 90 秒分镜与真实路径录屏。 |

**验收范围**　A04–A16、A21–A22、UI01–UI10、Q04，与 [复查分工](verification.md) 对照。每次至少给一项正例、一项反例及持久化或界面证据。只登记真正验证的编号。

**并行推进**　候选字段未到时先用测试宿主。不要写死引文、改公共入口或把前端按钮当成授权。

## 可复制的首条 Codex 指令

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
