# RadLoop · 影迹

Zero-to-SGLang Hackathon 项目。用虚构的肺结节文字报告核查三类问题，包括有复查建议却没人跟进、收到报告却没评价原目标、更正或下一轮建议遗漏。医护和患者在同一轮次上协作，医生作最终医疗决定。

**第二阶段团队验收基线** · `feature/phase2-backend` · 基于 V4.0.0 Phase 1。PostgreSQL、FastAPI、四端界面和独立 Worker 已在本机联通。可关闭推理走完全流程。显式测试提供方仅注入候选。真实 SGLang、模型评估、院内数据接管和部署待后续阶段。项目版本号沿用原值。

## 从这里开始

|读者|入口|
|---|---|
|2 号独立验收|[首次接手与任务书](docs/team/02-review.md) · [复制给 Codex 的完整指令](docs/team/02-codex.md)|
|3 号推理适配|[独立推理工程](inference/README.md) · 激活含 Pydantic 的环境后运行 `inference/check.sh`|
|负责人及四端开发|[职责、共同基线与分支](docs/team/README.md) · [负责人观察与待核查问题](docs/observations.md)|
|先看业务|[一名患者的经历及权限矩阵](docs/business.md) · [T1 至 T6 操作手册](docs/phase2-acceptance.md)|
|再看工程|[服务和代码入口](docs/architecture.md) · [逻辑关系与迁移](docs/database.md) · [运行与验证](docs/development.md)|
|追查历史|[迁移前业务清单及 CORE-001 分批测试记录](docs/phase2-history.md) · [协作规范](AGENTS.md)|

## 启动一次本机演练

先按[运行手册](docs/development.md)准备依赖。在仓库根目录执行

```bash
. .venv/bin/activate
(cd frontend && npm run build)
python -m scripts.demo --port 18182
```

终端私下输入临时口令，打开 [四端登录](http://127.0.0.1:18182/)。医生 `doc`，护士 `nurse`，管理员 `manager`，患者在页面注册。先做 T1。按 Ctrl+C 销毁本轮临时库。持久化开发需按手册模式 C 单独建库，当前没有一键持久化入口。仅用虚构内容，禁止输入真实病历、联系方式或日常口令。

第一阶段 MSW 交互保留在 `frontend`。后续按负责人审查、第二阶段验收、第三阶段模型接入、全系统联调、部署与参赛交付推进。旧主线可通过 `archive/pre-v4-phase1` 和 `archive-pre-v4-phase1` 查询。保留[上游许可证](LICENSE.md)、[前端许可证](frontend/LICENSE)和[第三方资源声明](frontend/public/licenses/README.txt)。
