# 工程边界与代码定位

第四阶段沿用已有原件、轮次和核查接口。医生原件详情可选择同时读取本版引文和关联计划。轮次详情按权限对照计划所用原版、责任区间和本轮核实原句。详见[读取路径、实施边界与回归](phase4-followup.md#维护与验证)。

## 技术栈与模块入口

React 18、TypeScript 严格模式、Vite 7、Arco Design React、React Router、TanStack Query、Zustand、Axios、Zod、ECharts、MSW 和 IndexedDB（idb）。主题样式位于 [theme.css](../frontend/src/styles/theme.css)，简体中文字体随依赖本地构建。

| 位置 | 内容与接管要点 |
| --- | --- |
| [frontend/src/pages](../frontend/src/pages)、[router](../frontend/src/router)、[layouts](../frontend/src/layouts) | 登录注册、身份路由、四端页面与布局 |
| [frontend/src/api](../frontend/src/api)、[services](../frontend/src/services) | 统一 HTTP、错误、幂等键、按业务划分的 Service。调用方通过 Service 访问 API |
| [frontend/contracts/openapi.yaml](../frontend/contracts/openapi.yaml) | OpenAPI 3.1，148 项操作。API 版本为 1.1.0。标有 `x-mock-only` 的 3 项仅用于演示 |
| [frontend/src/contracts](../frontend/src/contracts) | TypeScript 业务对象与可执行 Zod Schema。`api.ts` 保留第一阶段命令，`phase2.ts` 组合并收紧真实 HTTP 输入输出，`access.ts`、`rules.ts` 定义权限和条件，`clinical.ts`、`audit.ts`、`operations.ts` 定义状态、关联与核查结果 |
| [frontend/src/mocks/repositories](../frontend/src/mocks/repositories) | `schema.ts` 表达实体关系，`identity.ts` 处理身份映射，`store.ts` 实现模拟事务与快照 |
| [frontend/src/mocks/handlers/dispatch.ts](../frontend/src/mocks/handlers/dispatch.ts)、[domain](../frontend/src/mocks/domain) | 鉴权、命令分派、幂等、版本冲突、报告及证据、通知与审计。`inference.ts` 按规则和经过时间模拟推理进度 |
| [frontend/tests/unit](../frontend/tests/unit)、[tests/e2e](../frontend/tests/e2e) | 业务不变量、HTTP 契约、四端协同、权限和人工闭环。重点保留 `coordination.spec.ts`、`workflow.spec.ts`、`clinical.spec.ts` |
| [frontend/public](../frontend/public)、[scripts](../frontend/scripts) | 品牌 Logo、MSW Worker、第三方声明、契约生成、架构与生产检查 |

[FastAPI](../backend/api.py) 从生成的 OpenAPI 注册 145 项真实业务操作，[校验器](../backend/contracts.py) 校验请求及响应。[业务分派](../backend/services/dispatch.py) 在事务内重新校验会话、授权、对象归属、条件和版本。幂等回放先复核当前访问权。状态与证据关系见[数据说明](database.md)。

## 实际调用方向

```text
React / TypeScript / Arco → 业务 Service → 统一 HTTP → FastAPI
                                                     ↓
                                         业务服务 ↔ PostgreSQL
                                                     ↑
                                  后台 Worker（复用业务服务）
                                         ↓ 统一 infer 接口
                      off | fixture | HTTP 契约 | SGLang 回环适配器
                                                      ↓
                                             本地模型结构化提取
```

正式构建仅经 HTTP。前端禁止直连推理服务。API、Worker 属于同一模块化单体的不同进程。推理模块只有当前任务所需的文档引用、版本、日期、文本和必要目标上下文，不连接业务库，不含台账结论、未来报告或最终判断。业务 ID 映射由后端持有。候选与医生签署的事实分开保存。

|排查目的|先读的实现|
|---|---|
|进程、路由、数据库就绪|[server](../backend/server.py)、[api](../backend/api.py)、[db](../backend/db.py) 和 [bootstrap](../backend/bootstrap.py)。`/ready` 要求唯一迁移 head 对齐，模型可用性另查监控|
|身份、最小字段和迟到响应|[auth](../backend/services/auth.py)、[core](../backend/services/core.py)、[scope](../backend/services/scope.py)、[views](../backend/services/views.py)、[HTTP](../frontend/src/api/http.ts)、[查询刷新](../frontend/src/hooks/data.ts)|
|档案、计划和发布|[archive](../backend/services/archive.py)、[cases](../backend/services/cases.py)、[documents](../backend/services/documents.py)、[plans](../backend/services/plans.py)、[publications](../backend/services/publications.py)|
|责任、预约、补证与审核|[tasks](../backend/services/tasks.py)、[coordination](../backend/services/coordination.py)、[materials](../backend/services/materials.py)、[reviews](../backend/services/reviews.py)、[proposals](../backend/services/proposals.py)|
|任务入队和恢复|[输入](../backend/services/inference_input.py)、[jobs](../backend/services/jobs.py)、[worker](../backend/worker.py)、[统一提供方](../inference/provider.py)|
|核查、原文及正式判断|[reconciliation](../backend/services/reconciliation.py)、[assessment](../backend/services/assessment.py)、[原文定位](../inference/validation.py)、[evidence](../backend/services/evidence.py)、[审核事项](../backend/services/audit.py)|
|管理与统计|[admin](../backend/services/admin.py)、[dashboard](../backend/services/dashboard.py)、[operations](../backend/services/operations.py)、[imports](../backend/services/imports.py)|

## 修改业务规则时

先在[权限矩阵](business.md)和[数据关系](database.md)确认角色、触发事件、版本及要保留的历史。以下路径相对 `backend/services/`，回归文件名相对 [backend/tests](../backend/tests) 和 [frontend/tests/real](../frontend/tests/real)。修改一条规则时，用相同前置条件各做一个允许和拒绝案例，核对拒绝原因、数据库增量、不可变事实、审计及其他角色可见范围。

|变更入口|权威判断与下游|优先复测|
|---|---|---|
|签发、建议与台账|documents → inference_input、jobs → [Worker](../backend/worker.py) → [提取与引文定位](../inference/validation.py) → facts、reconciliation → audit、dashboard。台账与责任变化只重核已有候选|test_schedule_boundaries、test_reconciliation、test_worker_recovery、inference.spec|
|计划、登记和发布|plans 决定版本、匹配预约与登记，coordination 核实选择，tasks 承办，publications 公开并分版收回执。轮次详情按需返回匹配摘要，提交重新校验|test_plans、test_commands、test_booking_outcome、booking.spec|
|原件与发布版次|core 统一病例和报告的版号顺序、计划替代关系。scope、cases 和 files 依据患者归属和确切公开版控制内容、附件、回执及作为计划依据的资格|test_version_order、test_records、test_case_basis、case-basis.spec|
|材料、评价和完成|materials 与 material_lineage 区分上传、核验及原件谱系。assessment_text 约束引文作用范围，assessment、evidence 与 reviews 分别核对候选、依据和当前决定|test_evaluation_evidence、test_target_integrity、test_shared_materials、manual.spec|
|补充、更正和下一轮|corrections 与 issue_history 保留直接父版和受影响的证据，comparison 核实对照，proposals 单独办理建议审批和登记|test_independent_recommendations、test_proposals、test_lifecycle、outage.spec|
|授权、交接和迟到响应|dispatch → core、scope → responsibility、tasks → views。同步复核 HTTP 会话、查询键和撤权时的在途请求|test_access、test_guards、test_rosters、responsibility.spec、revocation.spec|
|管理监控与统计|operations 分开统计作业、实际发送、返回、采信与核对。dashboard 按角色汇总，原件和理由不进入监控|test_model_monitor、test_statistics、test_read_projections、admin.spec|

公共 HTTP 变更从 [contracts](../frontend/src/contracts) 的输入、输出、角色及条件开始，同步生成 YAML，再核对后端校验和处理器、Service、表单及浏览器。推理结构从 [contract.py](../inference/contract.py) 和对应版本的 Schema 开始。变更数据库前先确认现有关系无法表达事实，新增增量迁移并用 [test_migrations](../backend/tests/test_migrations.py) 核对新库与已有历史。命令统一见[运行手册](development.md#持续集成)。

### 按提交生成接口索引

沿用先前审查索引的操作、权限和代码定位方式，避免再维护一份静态路由表。在根目录激活后端环境后运行以下只读命令，无需数据库。再查实际 `/openapi.json` 和每项资源授权，角色上限不能单独证明可访问。

```bash
python - <<'PY'
from backend.contracts import routes
from backend.services.dispatch import HANDLERS
from backend.models import Base
assert routes().keys() == HANDLERS.keys()
for name, (method, path, spec) in sorted(routes().items()):
    f = HANDLERS[name]
    print(name, method, "/api/v1"+path, spec["summary"], spec["x-permission"],
          spec.get("x-roles", []), f.__module__, f.__code__.co_firstlineno)
for mapper in sorted(Base.registry.mappers, key=lambda m: m.local_table.name):
    print(mapper.local_table.name, mapper.class_.__module__, mapper.class_.__name__)
print(len(routes()), len(Base.metadata.tables))
PY
```

HTTP 契约更新从 Zod 开始，在 frontend 执行 `npm run contract`，审查生成 YAML，执行 `npm run check`、类型及双方契约测试。推理输入输出另以 [contract.py](../inference/contract.py) 为准。详见[数据库](database.md)、[推理变更流程](../inference/README.md)和[运行手册](development.md)。
