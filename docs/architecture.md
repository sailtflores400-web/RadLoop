# 工程来源

前端基于 Arco Enterprise Admin，见 [前端地图](frontend.md)。后端自 V3.9 保持同一 Fastro 基线。



采用 [Benav Labs Fastro](https://github.com/benavlabs/FastAPI-boilerplate/tree/b2c29003281834d5d4b51fb4e595773fb6995363) v0.20.0，提交 b2c29003281834d5d4b51fb4e595773fb6995363，accounts-rbac 精简版。上游 MIT 原文保留在根目录 LICENSE.md，仅说明上游许可。RadLoop 自有部分尚未指定对外许可。保留源文件署名与前端离线页面中的许可。外发前核对依赖和模型许可。

## 来源

从固定提交的 GitHub codeload ZIP 取得上游，先应用本地实验交付补丁 03_minimal 部分，再复制并应用 04_radloop_poc 部分。将该树作为仓库根以保留 uv 工作区与 backend、cli 相对路径。上游发布工作流及模板未启用，根说明改为本项目指南。前端从原包应用 05_frontend_poc 补丁。未将整套选型实验、缓存或个人环境带入仓库。历史团队指令仅供回溯。原版与新路径的对应见 docs/history/v3.8/files.sha256 及同目录 originals。
- RadLoop-Team-Starter-v3.8.zip · `e70ea6ed946e16612524a89961f526c989e51bf85e21d968ad442c4922588218`
- 07_ENGINEERING_PATCH.diff · `fafb9bddddd0eb3810adbf5c3b9db6d4ec7fb39cd699d15040d1b8392d267c4c`
- 08_REPRODUCIBLE_EVIDENCE.zip · `db3057ba6825af79767d255da430adda5244b6e1500f32daf30ca74d0fbe1977`
- fast.zip · `2e59059968ee95669da5dfb2938f303d097c599d69559c122915b2f9910d2876`

## 路径和事务

浏览器经 Vite 同源代理访问本机 FastAPI。框架会话与登录保护写入 PostgreSQL。SESSION_BACKEND 与 RATE_LIMITER_BACKEND 均为 database，CREATE_TABLES_ON_STARTUP=false。无需 Redis 服务，锁内仍有 Python 客户端。API 和独立 Worker 共用 backend/src 与数据库工厂。Worker 领取后提交并释放连接，推理在事务外，写回时复核租约和文档版本。浏览器不直接连模型。模拟 Worker 为单次执行，后续 SGLang 服务另起进程。浏览器接口和权限边界见 docs/team/interfaces.md。

| 处置 | 资产 | 限制与负责人 |
|---|---|---|
| 保留 | 上游会话、登录、RBAC、SQLAlchemy、两次迁移、锁文件、CLI 兼容修改 | 2 号禁止重跑裁剪或更改已执行迁移，检查上游仍开放的账号路由。当前开发库应用角色兼任库所有者，交付前按 S2 分离权限 |
| 保留并扩展 | radloop 的身份适配、授权、计划、交接、回执、审计、幂等 | 2 号补自助开户、无预约、覆盖范围、计划替代、发布历史及审核有效性。患者手机已预建，验证码和绑定票据仅用于本地 |
| 保留并扩展 | reports 的文档、作业、领取与重试 | 3 号补真实模型、超时、长作业、跨 ref 更正及引文校验。2 号审迁移与审核事务 |
| 保留并扩展 | main.tsx、app/api.ts、pages/ReviewPage.tsx | 登录、角色操作、单次回执和按事项加载原文可用。院内核查、候选交互和患者完整旅程待实现 |
| 仅用于开发 | seed_rad.py、simulate、演示收件箱、测试注入 | 初始化以预约预建草稿。模拟按局部分句生成候选，不能计入模型效果。当前模拟回放允许医生确认，本机制不能直接进入正式医疗流程 |
| 不引入 | 原实验根目录、个人账号、真实资料、Redis 服务、Taskiq、SQLAdmin、旧版部署工作流 | 使用个人隔离库。无需下载完整实验包 |

**业务缺口**　从独立文档发现事项尚未实现。当前 POST 文档须先有计划。提交新报告的联调不能证明漏登召回。当前 amends 存储引用，同一 ref 版本检查不等于跨文档更正。模拟生成的下一轮须补齐来源、覆盖和撤回规则。review 当前依赖模拟 support，需允许授权医生核实、修正并记录理由，冲突或资料不足不可自动结案。模型不可产生正式医嘱。
