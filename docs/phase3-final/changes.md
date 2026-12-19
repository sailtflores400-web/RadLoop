# 工作区、归属和逐文件清单

[验收报告](../phase3-final-acceptance.md)　·　[缺陷与复测](defects.md)

分支 `feature/phase3-sglang` 的 HEAD 为 `b48649eef8cf7d4f2d456a23305951798e641c17`。开工前 68 份受跟踪修改、24 份未跟踪文件，暂存区为空。原始 334 份文件和既有交付包逐文件相同。比较对象为开工快照，避免把合入当前工作区但尚未提交的前人成果算为本轮新写。后续参考提交 `f0c448ef487df173d130f20d22b595f75c343859` 涉及 17 个文件，当时 12 个相同，5 个已有第三阶段扩展。仅核对，未合并或切换分支。

旧 ZIP 文件 `phase3-b48649eef8cf-20261219.zip` 的 SHA-256 为 `061ecdcc033880294033b12677bfc508dcf40ac6ee834d2800791374487203ef`。使用 `git ls-files -co --exclude-standard` 与 `scripts.handoff.manifest()` 对齐交付路径，再按开工 SHA-256 分组。HEAD 表示开工内容与提交一致，M 表示开工已修改，?? 表示开工已存在但未跟踪。未作提交、推送或全局配置变更。

共 351 个文件。相对开工新增 17，修改 34，逐字节复用 300，缺少 0。本轮修改的文件中 25 份已有未提交差异，4 份开工时已未跟踪，5 份来自未变更的提交。逐文件摘要和 Git 状态另见 ZIP 同名的 .files.sha256、.changes.json。

## 本轮新增（17）

| 开工归属 | 路径 |
|---|---|
| 新增 | [backend/services/assessment_text.py](../../backend/services/assessment_text.py) |
| 新增 | [backend/tests/test_evaluation_evidence.py](../../backend/tests/test_evaluation_evidence.py) |
| 新增 | [backend/tests/test_provider_boundaries.py](../../backend/tests/test_provider_boundaries.py) |
| 新增 | [docs/phase3-final-acceptance.md](../../docs/phase3-final-acceptance.md) |
| 新增 | [docs/phase3-final-results.json](../../docs/phase3-final-results.json) |
| 新增 | [docs/phase3-final/cases.md](../../docs/phase3-final/cases.md) |
| 新增 | [docs/phase3-final/changes.md](../../docs/phase3-final/changes.md) |
| 新增 | [docs/phase3-final/defects.md](../../docs/phase3-final/defects.md) |
| 新增 | [docs/phase3-final/demo.md](../../docs/phase3-final/demo.md) |
| 新增 | [docs/phase3-final/evidence.json](../../docs/phase3-final/evidence.json) |
| 新增 | [docs/phase3-final/model.md](../../docs/phase3-final/model.md) |
| 新增 | [frontend/tests/real/booking.spec.ts](../../frontend/tests/real/booking.spec.ts) |
| 新增 | [frontend/tests/real/checklist.ts](../../frontend/tests/real/checklist.ts) |
| 新增 | [frontend/tests/real/conditions.spec.ts](../../frontend/tests/real/conditions.spec.ts) |
| 新增 | [frontend/tests/real/queue.spec.ts](../../frontend/tests/real/queue.spec.ts) |
| 新增 | [frontend/tests/real/revocation.spec.ts](../../frontend/tests/real/revocation.spec.ts) |
| 新增 | [scripts/verify_acceptance.py](../../scripts/verify_acceptance.py) |

## 本轮修改（34）

| 开工归属 | 路径 |
|---|---|
| M | [README.md](../../README.md) |
| M | [backend/services/assessment.py](../../backend/services/assessment.py) |
| M | [backend/services/audit.py](../../backend/services/audit.py) |
| M | [backend/services/corrections.py](../../backend/services/corrections.py) |
| M | [backend/services/evidence.py](../../backend/services/evidence.py) |
| M | [backend/services/facts.py](../../backend/services/facts.py) |
| M | [backend/services/jobs.py](../../backend/services/jobs.py) |
| M | [backend/services/plans.py](../../backend/services/plans.py) |
| M | [backend/services/reconciliation.py](../../backend/services/reconciliation.py) |
| M | [backend/services/reviews.py](../../backend/services/reviews.py) |
| HEAD | [backend/tests/test_access.py](../../backend/tests/test_access.py) |
| M | [backend/tests/test_attribution.py](../../backend/tests/test_attribution.py) |
| M | [backend/tests/test_followup.py](../../backend/tests/test_followup.py) |
| M | [backend/tests/test_migrations.py](../../backend/tests/test_migrations.py) |
| ?? | [backend/tests/test_model_monitor.py](../../backend/tests/test_model_monitor.py) |
| HEAD | [backend/tests/test_reconciliation.py](../../backend/tests/test_reconciliation.py) |
| ?? | [backend/tests/test_schedule_boundaries.py](../../backend/tests/test_schedule_boundaries.py) |
| M | [backend/tests/test_target_integrity.py](../../backend/tests/test_target_integrity.py) |
| M | [docs/development.md](../../docs/development.md) |
| M | [frontend/contracts/openapi.yaml](../../frontend/contracts/openapi.yaml) |
| HEAD | [frontend/src/components/business/Arrangements.tsx](../../frontend/src/components/business/Arrangements.tsx) |
| M | [frontend/src/components/business/DoctorActions.tsx](../../frontend/src/components/business/DoctorActions.tsx) |
| M | [frontend/src/components/business/JobQueue.tsx](../../frontend/src/components/business/JobQueue.tsx) |
| HEAD | [frontend/src/contracts/phase2.ts](../../frontend/src/contracts/phase2.ts) |
| M | [frontend/src/contracts/rules.ts](../../frontend/src/contracts/rules.ts) |
| M | [frontend/src/hooks/data.ts](../../frontend/src/hooks/data.ts) |
| M | [frontend/src/pages/doctor/PlanForm.tsx](../../frontend/src/pages/doctor/PlanForm.tsx) |
| M | [frontend/tests/real/actions.ts](../../frontend/tests/real/actions.ts) |
| ?? | [frontend/tests/real/ai-sglang.spec.ts](../../frontend/tests/real/ai-sglang.spec.ts) |
| M | [frontend/tests/real/inference.spec.ts](../../frontend/tests/real/inference.spec.ts) |
| HEAD | [frontend/tests/real/lifecycle.spec.ts](../../frontend/tests/real/lifecycle.spec.ts) |
| ?? | [frontend/tests/real/multiple.spec.ts](../../frontend/tests/real/multiple.spec.ts) |
| M | [inference/README.md](../../inference/README.md) |
| M | [scripts/handoff.py](../../scripts/handoff.py) |

## 原样复用（300）

下面逐项列出原样复用的工程文件。配置模板为仓库的公共样例，真实服务、权重、依赖目录和临时运行环境在包外。

- `.` 下的 `.gitignore`、`AGENTS.md`、`LICENSE.md`、`alembic.ini`
- `.github` 下的 `pull_request_template.md`
- `.github/workflows` 下的 `radloop.yml`
- `backend` 下的 `__init__.py`、`api.py`、`bootstrap.py`、`contracts.py`、`db.py`、`errors.py`、`requirements.txt`、`server.py`、`worker.py`
- `backend/migrations` 下的 `env.py`、`script.py.mako`
- `backend/migrations/versions` 下的 `0001_identity_and_clinical_records.py`、`0002_durable_inference.py`、`0003_assignment_authority.py`、`0004_notification_outcomes.py`、`0005_notice_scope.py`、`0006_proposal_history.py`、`0007_external_receipt.py`、`0008_case_basis.py`、`0009_inference_observations.py`
- `backend/models` 下的 `__init__.py`、`base.py`、`clinical.py`、`execution.py`、`identity.py`、`work.py`
- `backend/services` 下的 `__init__.py`、`admin.py`、`archive.py`、`auth.py`、`cases.py`、`comparison.py`、`coordination.py`、`core.py`、`dashboard.py`、`dispatch.py`、`documents.py`、`external_receipt.py`、`files.py`、`imports.py`、`inference_input.py`、`issue_history.py`、`material_lineage.py`、`materials.py`、`operations.py`、`proposals.py`、`publications.py`、`query.py`、`responsibility.py`、`scope.py`、`tasks.py`、`views.py`
- `backend/tests` 下的 `__init__.py`、`conftest.py`、`test_booking_outcome.py`、`test_case_basis.py`、`test_commands.py`、`test_feedback.py`、`test_guards.py`、`test_handoff.py`、`test_identity.py`、`test_imports.py`、`test_independent_recommendations.py`、`test_inference.py`、`test_lifecycle.py`、`test_manual.py`、`test_pending.py`、`test_plans.py`、`test_proposals.py`、`test_records.py`、`test_rosters.py`、`test_shared_materials.py`、`test_statistics.py`、`test_surface.py`、`test_transport.py`、`test_workbench.py`、`test_worker_recovery.py`
- `docs` 下的 `architecture.md`、`business.md`、`database.md`、`observations.md`、`phase2-acceptance.md`、`phase2-history.md`、`phase3.md`
- `docs/phase3-evaluation` 下的 `cases.csv`、`criteria.json`、`expected.json`、`index.html`、`inputs.json`、`performance.csv`、`responses.jsonl`、`worker.csv`
- `docs/team` 下的 `02-codex.md`、`02-review.md`、`03-preflight.md`、`README.md`
- `frontend` 下的 `.env.development`、`.env.example`、`.env.production`、`.gitignore`、`.prettierrc`、`LICENSE`、`index.html`、`package-lock.json`、`package.json`、`playwright.config.ts`、`playwright.real.config.ts`、`tsconfig.json`、`vite.config.ts`、`vitest.config.ts`
- `frontend/public` 下的 `logo.svg`、`mockServiceWorker.js`
- `frontend/public/licenses` 下的 `README.txt`、`arco-design.txt`、`echarts-NOTICE.txt`、`echarts-d3.txt`、`msw.txt`、`noto-sans-sc.txt`
- `frontend/scripts` 下的 `check.ts`、`contract.ts`、`dependencies.ts`、`openapi.ts`、`production-smoke.ts`
- `frontend/src` 下的 `App.tsx`、`main.tsx`
- `frontend/src/api` 下的 `errors.ts`、`http.ts`、`idempotency.ts`
- `frontend/src/app` 下的 `config.ts`
- `frontend/src/assets` 下的 `imaging.svg`
- `frontend/src/components/business` 下的 `ArchiveActions.tsx`、`Attachments.tsx`、`DutyQueue.tsx`、`LinkEvidence.tsx`、`NurseActions.tsx`、`Overview.tsx`、`Responsibilities.tsx`、`TargetVerification.tsx`
- `frontend/src/components/charts` 下的 `Charts.tsx`、`ECharts.tsx`
- `frontend/src/components/common` 下的 `Brand.tsx`、`Views.tsx`
- `frontend/src/components/forms` 下的 `CodePointTextArea.tsx`、`Command.tsx`、`PeriodInput.tsx`
- `frontend/src/contracts` 下的 `access.ts`、`api.ts`、`audit.ts`、`base.ts`、`clinical.ts`、`filters.ts`、`operations.ts`
- `frontend/src/hooks` 下的 `patients.ts`
- `frontend/src/layouts` 下的 `AuthLayout.tsx`、`PatientLayout.tsx`、`StaffLayout.tsx`
- `frontend/src/mocks` 下的 `browser.ts`
- `frontend/src/mocks/domain` 下的 `audit.ts`、`auth.ts`、`cases.ts`、`context.ts`、`coordination.ts`、`dashboard.ts`、`duty.ts`、`evidence.ts`、`followups.ts`、`inference.ts`、`reports.ts`、`responsibilities.ts`、`system.ts`、`views.ts`
- `frontend/src/mocks/fixtures` 下的 `seed.ts`、`telemetry.ts`
- `frontend/src/mocks/handlers` 下的 `dispatch.ts`、`http.ts`
- `frontend/src/mocks/repositories` 下的 `identity.ts`、`schema.ts`、`store.ts`
- `frontend/src/pages/admin` 下的 `DataManagement.tsx`、`Departments.tsx`、`Operations.tsx`、`Permissions.tsx`、`Settings.tsx`、`Users.tsx`
- `frontend/src/pages/auth` 下的 `Account.tsx`、`Login.tsx`
- `frontend/src/pages/doctor` 下的 `Audit.tsx`、`CaseEditor.tsx`、`Cases.tsx`、`Dashboard.tsx`
- `frontend/src/pages/exception` 下的 `Exception.tsx`
- `frontend/src/pages/nurse` 下的 `Appointments.tsx`、`Assistant.tsx`、`Feedback.tsx`、`Handovers.tsx`、`Home.tsx`
- `frontend/src/pages/patient` 下的 `Feedback.tsx`、`Followups.tsx`、`Home.tsx`、`UploadReport.tsx`
- `frontend/src/pages/shared` 下的 `AccountPages.tsx`、`Followups.tsx`、`Patients.tsx`、`Reports.tsx`、`RoundDetail.tsx`
- `frontend/src/router` 下的 `Workspace.tsx`、`navigation.tsx`
- `frontend/src/services` 下的 `accounts.ts`、`clinical.ts`、`index.ts`、`operations.ts`、`pages.ts`、`phase2.ts`
- `frontend/src/stores` 下的 `session.ts`
- `frontend/src/styles` 下的 `auth.css`、`business.css`、`patient.css`、`staff.css`、`theme.css`
- `frontend/src/utils` 下的 `evidence.ts`、`labels.ts`、`materials.ts`、`period.ts`
- `frontend/tests/e2e` 下的 `actions.ts`、`audit.spec.ts`、`clinical.spec.ts`、`coordination.spec.ts`、`operations.spec.ts`、`selection.spec.ts`、`views.spec.ts`、`workflow.spec.ts`
- `frontend/tests/real` 下的 `admin.spec.ts`、`case-basis.spec.ts`、`identity.spec.ts`、`imports.spec.ts`、`manual.spec.ts`、`originals.spec.ts`、`outage.spec.ts`、`responsibility.spec.ts`
- `frontend/tests/unit` 下的 `business.test.ts`、`client.ts`、`commands.test.ts`、`dependencies.test.ts`、`errors.test.ts`、`exchangeReporter.ts`、`http.test.ts`、`invariants.ts`、`openapi.ts`、`pages.test.ts`、`phase2.test.ts`、`session.test.ts`
- `inference` 下的 `__init__.py`、`__main__.py`、`check.sh`、`config.example.toml`、`contract.py`、`provider.py`、`requirements.txt`、`sglang.py`、`validation.py`
- `inference/examples` 下的 `batch.jsonl`、`fixture.toml`、`pairs.json`
- `inference/examples/inputs` 下的 `addendum.json`、`discussion.json`、`empty.json`、`evaluation.json`、`formal.json`、`schedule.json`
- `inference/examples/invalid` 下的 `bad-quote.json`、`mixed.jsonl`
- `inference/examples/responses` 下的 `addendum.json`、`discussion.json`、`empty.json`、`evaluation.json`、`formal.json`、`schedule.json`
- `inference/schemas` 下的 `input-1.0.json`、`input-1.1.json`、`output-1.0.json`、`output-1.1.json`、`validated-1.0.json`、`validated-1.1.json`
- `inference/tests` 下的 `__init__.py`、`http_server.py`、`replacement.py`、`test_contract.py`、`test_replacement.py`、`test_sglang.py`
- `scripts` 下的 `__init__.py`、`demo.py`、`isolate.py`、`phase3_eval.py`、`phase3_perf.py`

## 开工时的未提交文件

此表用于将本轮处理范围与原有修改交叉核验。

| 开工 | 本轮 | 路径 |
|---|---|---|
| M | 复用 | `AGENTS.md` |
| M | 修改 | `README.md` |
| ?? | 复用 | `backend/migrations/versions/0009_inference_observations.py` |
| M | 复用 | `backend/models/work.py` |
| M | 修改 | `backend/services/assessment.py` |
| M | 修改 | `backend/services/audit.py` |
| M | 修改 | `backend/services/corrections.py` |
| M | 复用 | `backend/services/documents.py` |
| M | 修改 | `backend/services/evidence.py` |
| M | 修改 | `backend/services/facts.py` |
| M | 复用 | `backend/services/imports.py` |
| M | 复用 | `backend/services/inference_input.py` |
| M | 修改 | `backend/services/jobs.py` |
| M | 复用 | `backend/services/materials.py` |
| M | 复用 | `backend/services/operations.py` |
| M | 修改 | `backend/services/plans.py` |
| M | 复用 | `backend/services/proposals.py` |
| M | 修改 | `backend/services/reconciliation.py` |
| M | 修改 | `backend/services/reviews.py` |
| M | 修改 | `backend/tests/test_attribution.py` |
| M | 修改 | `backend/tests/test_followup.py` |
| M | 复用 | `backend/tests/test_handoff.py` |
| ?? | 复用 | `backend/tests/test_independent_recommendations.py` |
| M | 复用 | `backend/tests/test_manual.py` |
| M | 修改 | `backend/tests/test_migrations.py` |
| ?? | 修改 | `backend/tests/test_model_monitor.py` |
| M | 复用 | `backend/tests/test_pending.py` |
| ?? | 修改 | `backend/tests/test_schedule_boundaries.py` |
| M | 复用 | `backend/tests/test_shared_materials.py` |
| M | 修改 | `backend/tests/test_target_integrity.py` |
| M | 复用 | `backend/worker.py` |
| M | 复用 | `docs/architecture.md` |
| M | 复用 | `docs/business.md` |
| M | 复用 | `docs/database.md` |
| M | 修改 | `docs/development.md` |
| M | 复用 | `docs/phase2-acceptance.md` |
| ?? | 复用 | `docs/phase3-evaluation/cases.csv` |
| ?? | 复用 | `docs/phase3-evaluation/criteria.json` |
| ?? | 复用 | `docs/phase3-evaluation/expected.json` |
| ?? | 复用 | `docs/phase3-evaluation/index.html` |
| ?? | 复用 | `docs/phase3-evaluation/inputs.json` |
| ?? | 复用 | `docs/phase3-evaluation/performance.csv` |
| ?? | 复用 | `docs/phase3-evaluation/responses.jsonl` |
| ?? | 复用 | `docs/phase3-evaluation/worker.csv` |
| ?? | 复用 | `docs/phase3.md` |
| ?? | 复用 | `docs/team/03-preflight.md` |
| M | 修改 | `frontend/contracts/openapi.yaml` |
| M | 复用 | `frontend/playwright.real.config.ts` |
| M | 复用 | `frontend/src/components/business/ArchiveActions.tsx` |
| M | 修改 | `frontend/src/components/business/DoctorActions.tsx` |
| M | 修改 | `frontend/src/components/business/JobQueue.tsx` |
| M | 复用 | `frontend/src/components/business/TargetVerification.tsx` |
| M | 复用 | `frontend/src/components/forms/Command.tsx` |
| M | 复用 | `frontend/src/contracts/api.ts` |
| M | 复用 | `frontend/src/contracts/audit.ts` |
| M | 复用 | `frontend/src/contracts/operations.ts` |
| M | 修改 | `frontend/src/contracts/rules.ts` |
| M | 修改 | `frontend/src/hooks/data.ts` |
| M | 复用 | `frontend/src/layouts/PatientLayout.tsx` |
| M | 复用 | `frontend/src/mocks/domain/reports.ts` |
| M | 复用 | `frontend/src/pages/admin/Operations.tsx` |
| M | 复用 | `frontend/src/pages/doctor/Audit.tsx` |
| M | 修改 | `frontend/src/pages/doctor/PlanForm.tsx` |
| M | 复用 | `frontend/src/pages/patient/UploadReport.tsx` |
| M | 复用 | `frontend/src/pages/shared/Reports.tsx` |
| M | 复用 | `frontend/src/pages/shared/RoundDetail.tsx` |
| M | 复用 | `frontend/src/styles/patient.css` |
| M | 复用 | `frontend/src/utils/labels.ts` |
| M | 复用 | `frontend/tests/e2e/actions.ts` |
| M | 修改 | `frontend/tests/real/actions.ts` |
| ?? | 修改 | `frontend/tests/real/ai-sglang.spec.ts` |
| M | 修改 | `frontend/tests/real/inference.spec.ts` |
| M | 复用 | `frontend/tests/real/manual.spec.ts` |
| ?? | 修改 | `frontend/tests/real/multiple.spec.ts` |
| ?? | 复用 | `frontend/tests/real/outage.spec.ts` |
| M | 复用 | `frontend/tests/unit/business.test.ts` |
| M | 修改 | `inference/README.md` |
| M | 复用 | `inference/__main__.py` |
| M | 复用 | `inference/config.example.toml` |
| M | 复用 | `inference/contract.py` |
| M | 复用 | `inference/provider.py` |
| ?? | 复用 | `inference/schemas/input-1.1.json` |
| ?? | 复用 | `inference/schemas/output-1.1.json` |
| ?? | 复用 | `inference/schemas/validated-1.1.json` |
| ?? | 复用 | `inference/sglang.py` |
| M | 复用 | `inference/tests/replacement.py` |
| ?? | 复用 | `inference/tests/test_sglang.py` |
| M | 复用 | `inference/validation.py` |
| M | 复用 | `scripts/demo.py` |
| M | 修改 | `scripts/handoff.py` |
| ?? | 复用 | `scripts/phase3_eval.py` |
| ?? | 复用 | `scripts/phase3_perf.py` |
