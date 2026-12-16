# 影迹协作规则

读 README.md、RadLoop-Team-v3.12.md、docs/team/README.md、本人任务卡、docs/team/interfaces.md 和相关阶段卡。四人独立克隆，各自 Codex 会话和数据库。只改卡片范围，涉及公共边界时提交接口需求给负责人，保留他人工作。默认不推送、不覆盖历史、不删除数据卷。

- 单一前端位于 frontend，Arco Enterprise Admin 已完成基础迁移。先看 docs/frontend.md。沿用路由清单、布局、主题、数据组件和 Fastro 会话。不得引入第二套账号或模拟 API。旧设计截图仅作业务参考。
- Fastro 公共层、授权、事务和迁移由 2 号维护。3 号主改 reports 与 Worker。角色菜单只负责导航，服务端核对科室、责任人、绑定和版本。浏览器只显示本人已发布内容。不要在日志、URL、提交或截图中留下凭据和真实患者信息。
- 保留 docs/PRD.md、docs/acceptance.md、docs/team/acceptance.csv 的全部产品条件。模型只交候选事实，程序校验版本和引文，医生作最终决定。缺资料与模型失败分开。预约、任务、发布、回执和轮次分开。禁止按病例 ID、文件名或答案写死结果。只用虚构数据。
- 每次改动先明确反例和验收条件。执行 bash scripts/check-team.sh；前端另跑组件、build 与 browser，后端事务及作业跑 integration。命令和测试依赖见 README。保留失败与未测范围，写本人进度。旧文档若与当前工程路径冲突，以根 README 和 docs/frontend.md 为准。
