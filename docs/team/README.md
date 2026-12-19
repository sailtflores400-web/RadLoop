# 团队基线与分支

团队以 `main` 为正式工程基线。按[首页快速开始](../../README.md#快速开始)独立克隆或快进同步，在干净且已核实的基线上为自己的任务新建分支。提交前记录 `git rev-parse HEAD`，按[运行手册](../development.md)回归，使用 [PR 模板](../../.github/pull_request_template.md)向 `main` 提交审查。指定批次复验仍以负责人交接清单中的完整 SHA 为准。

保留 `feature/phase2-backend` 和 `feature/phase3-sglang` 供历史追溯。第二阶段后续修复已纳入第三阶段，无需再次合并。禁止覆盖他人工作、强推、改写共享历史或自动合并。跨模块变更先协调责任人，尤其是 2、3 号共同维护的推理契约。

|负责人|工作区|边界|
|---|---|---|
|1 号|frontend/src/pages/patient、auth、公共布局、HTTP 与会话|患者和公共前端，协作处理绑定与跨端授权|
|2 号|backend、scripts、alembic.ini，原[独立任务](02-review.md)与[执行指令](02-codex.md)|数据库、业务授权和事务、Worker、证据校验、必要四端修复|
|3 号|[推理入口](../../inference/README.md)，inference/provider.py、提示词、解析及性能测试|按[自检流程](03-preflight.md)验证推理提供方，不介入临床业务或数据库|
|4 号|frontend/src/pages/doctor、nurse、admin、shared 及医护管理组件|医护、管理员及共享业务界面，与 2 号协调必要修复|
|项目负责人|授权及医疗边界、审查和验收|决定集成时间、PR 和合并，不以本地演练代替验收|

<details>
<summary>历史流程 · 仅用于复查第二阶段验收和第三阶段首次开工</summary>

以下分支起点、提交与 PR 目标仅对应当时任务。日常开发请使用上方的正式基线。

## 首次克隆

本仓库交付时为私有。需要已有仓库读权限和本机 GitHub 认证，不能把访问令牌嵌入 URL。无权限时请联系负责人，禁止更改仓库可见性。在新目录执行。下面第二步对照负责人提供的交付 SHA，不在变化的分支顶端盲开分支。远端已演进时共同确认是否仍基于原提交。没有交付 SHA 时先获取清单。

```bash
git clone --single-branch --branch feature/phase2-backend https://github.com/sailtflores400-web/RadLoop.git RadLoop-review
cd RadLoop-review
git remote get-url origin
git status --short --branch
git ls-remote --heads origin refs/heads/feature/phase2-backend refs/heads/main
git rev-parse HEAD
read -r -p '负责人给出的完整交付 SHA ' BASE
test "${#BASE}" = 40 && git merge-base --is-ancestor "$BASE" origin/feature/phase2-backend
```

验证成功且工作区干净后，仅在自己克隆里选择自己的一条命令。已有同名分支先检查历史，不能覆盖。

```bash
# 2 号
git switch -c fix/phase2-review "$BASE"
# 3 号在自己的克隆执行，不能接着执行上一条
git switch -c feature/phase3-sglang "$BASE"
```

## 已有工作目录

先 `git status --short --branch`、`git diff --stat`、`git diff --cached --stat`、`git remote get-url origin`。核对仓库地址。存在改动、冲突或基线不明就留下原目录，在新目录首次克隆。远端查看和比较可用

```bash
git fetch --no-tags origin refs/heads/feature/phase2-backend:refs/remotes/origin/feature/phase2-backend
git log --oneline --left-right HEAD...origin/feature/phase2-backend
git branch -vv
```

已有个人分支仅在确认归属、干净且历史兼容后继续，明确记录原起点。不同历史交给负责人协商，禁止强推、覆盖、变基共享历史或自动合并。合并前先沟通迁移、数据影响、接口及回退。2、3 号共管 inference/contract.py，禁止另造类型。变更先提出版本和双读转换方案，双方重跑独立契约、存量兼容及 Worker 联调。

## 提交与审查

先按[运行手册](../development.md)回归，检查未跟踪文件、忽略项、密钥和测试产物。本人决定提交时逐个 `git add -- 文件路径`，文档、测试、迁移和契约与相应修复一同可运行。核对以下结果后再提交。

```bash
git diff --check
git status --short
git diff --cached --stat
git diff --cached --name-status
git diff --cached --check
git diff --cached
```

2 号将[报告模板](02-review.md)填成 `docs/team/02-report.md`，包括失败和未测项，随修复提交。本人决定后执行 `git commit -m "fix(phase2): 修复已复现的具体问题"`（按实际内容改标题），确认当前分支，再执行 `git push -u origin fix/phase2-review`。3 号在自己分支授权提交后用 `git push -u origin feature/phase3-sglang`。非快进拒绝时停止推送并保留工作。

2 号后续 PR 目标为 `feature/phase2-backend`。用[PR 模板](../../.github/pull_request_template.md)附报告路径、基线、提交和证据。3 号先独立准备，正式集成目标由负责人在第二阶段进入 main 后确认。建议顺序为 2 号修复 → 第二阶段开发分支 → 负责人审查与阶段验收 → main → 第三阶段正式集成。全部合并须另获负责人授权。

包含本轮[工作流](../../.github/workflows/radloop.yml)的版本对 PR 和指定分支推送执行全栈检查。触发条件、浏览器手动入口和首次推送核验见[运行手册](../development.md#持续集成)。PR 仍须记录实际基线、本地结果、失败和未验证范围。干净检出只包含已提交内容，核对新增脚本、测试、迁移、生成契约和冻结材料，勿带入凭据及测试产物。

</details>
