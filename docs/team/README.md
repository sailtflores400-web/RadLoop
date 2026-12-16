# V3.12 四人开工索引

从 [团队指南](../../RadLoop-Team-v3.12.md) 开始。每人一个克隆目录、一个数据库环境、一个 Codex 会话。只粘贴自己卡片中的完整指令。下表为团队主改约定，尚未配置 GitHub 强制权限。需要跨界修改时由主改人单独交付，其他人先完成模块内测试。

| 主改人 | 可直接修改 | 交接与复核 |
|---|---|---|
| [1 号 · 登录与患者](01-patient.md) | frontend/src/main.tsx、frontend/src 下的 app/、layouts/、components/、api/contracts.ts、features/access/、features/patient/、Shared.tsx、radloop.css、公共样式、前端构建与锁、tests/integration/browser.py、tests/patient/、docs/progress.md | 给 4 号提供稳定请求函数和页面挂载，复核院内页面，汇总验收 |
| [2 号 · 公共服务](02-core.md) | backend/ 中除 reports 和其专属测试外的文件、backend/migrations/、根 pyproject.toml 与 uv.lock、deploy/、scripts/dev/、scripts/radloop.sh、tests/integration/business.py、scripts/check_contract.py、docs/team/openapi-v3.9.json、frontend/src/api/schema.d.ts（仅生成）、CI、README、AGENTS、接口文档 | 维护唯一迁移链、授权和版本，审 3 号事务。自己提交的授权与迁移由 3 号复核，1 或 4 号补用户测试 |
| [3 号 · 报告与推理](03-inference.md) | backend/src/modules/reports/、backend/tests/reports/、tests/integration/jobs.py、research/、scripts/sglang-local.sh、scripts/probe.py | 提交表结构和约束给 2 号合并迁移，给 4 号候选及失败样例。不直接发布计划或结案 |
| [4 号 · 院内工作台](04-staff.md) | frontend/src/pages/、frontend/src/features/staff/ 及其局部样式和单元测试、tests/staff/、docs/demo/ | 负责医生、护士、负责人和管理员界面。新增护士反馈页放入 pages/，沿用已接好的路由入口。复核患者端 |

全员只写自己的 status 文件。main.tsx 是正式入口，仅 1 号维护。共同使用 [当前接口](interfaces.md) 和 [验收分工](verification.md)。未建的模块子目录由主改人按任务创建。设计、验收及共享数据变更经对应双方确认后由 2 号合并。1、4 号若互换职责，目录、验收和交接一起互换。

[前端开发地图](../frontend.md) 给出接入路径与生成命令。2 号统一更新契约，3 号不直接修改全局快照。
