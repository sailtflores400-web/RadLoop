# 版本记录

按仓库已有预发布标签记录工程版本。API 文档和数据库迁移各自维护版本。

## 4.0.0 · 2026-12-21

从 `v4.0.0-phase1` 起，影迹扩展到真实后端、独立推理和四端协作。本版用于隔离环境的虚构病例演练。

### 本版材料处理

- 患者可在已登记的随访轮次反馈医院或检查日、报告或附件、任务关联和重复登记问题。答复与转交沿用已有权限、任务与审计。多份报告时医生明确选择需补证的原件，服务端拒绝跨检查补交。见提交 `0fe7347`。
- 文件先在本地选择、预览和去重，保存或提交时上传。同一表单可保留已暂存文件，支持部分失败后重试。附件关联与移除检查历史病例单和报告版本引用。见提交 `3929bfb`、`e289908` 和 `880637d`。

### 此前合入的主要变化

- [#1](https://github.com/sailtflores400-web/RadLoop/pull/1)、[#2](https://github.com/sailtflores400-web/RadLoop/pull/2)、[#3](https://github.com/sailtflores400-web/RadLoop/pull/3) 引入 FastAPI、PostgreSQL 与 SGLang 协作，补充原文核查和患者可见范围控制。
- [#4](https://github.com/sailtflores400-web/RadLoop/pull/4) 修复路由依赖安全告警。[#5](https://github.com/sailtflores400-web/RadLoop/pull/5) 至 [#8](https://github.com/sailtflores400-web/RadLoop/pull/8) 加强目标核实，防止仅凭预约或流程记录完成随访。
- [#9](https://github.com/sailtflores400-web/RadLoop/pull/9) 至 [#11](https://github.com/sailtflores400-web/RadLoop/pull/11) 更新产品说明、计划依据选择、分轮收件、责任交接、导入排错和推理监控。

### 兼容性与范围

- 与上述 #11 的主线相比，未增加迁移、HTTP 字段或权限，沿用迁移 `0009` 和 OpenAPI 中的接口版本 `1.1.0`。早期浏览器 Mock 数据不会导入 PostgreSQL。安装与构建参见[快速开始](README.md#快速开始)。
- 真实后端仅接收虚构 UTF-8 TXT。登记差异反馈不会改写历史检查、撤挂任务或合并病史。补交、正式报告更正与复核分别办理。
- 取消选择不删除服务器附件。已上传但尚未提交成功的文件可能保留，刷新后无跨页面恢复。未设自动清理或保留期限。详见[业务边界](docs/phase4-followup.md#登记差异与附件重试)。
