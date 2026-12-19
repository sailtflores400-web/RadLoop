# RadLoop · 影迹

Zero-to-SGLang Hackathon 项目。用虚构的肺结节文字报告核查三类问题，包括有复查建议却没人跟进、收到报告却没评价原目标、更正或下一轮建议遗漏。医护和患者在同一轮次上协作，医生作最终医疗决定。

**第三阶段本机联调** · `feature/phase3-sglang`。可用 PostgreSQL、FastAPI、独立 Worker 和本机 SGLang 演练四端协作。默认关闭推理，保留人工路径。模型只提交附引文的候选。所有验证使用虚构资料，未开展院内接管、临床验证或部署。

## 从这里开始

|读者|入口|
|---|---|
|接手本版|[工程审计与问题清单](docs/engineering-audit.md) · [按业务改代码](docs/architecture.md#修改业务规则时) · [本地回归与 CI](docs/development.md#d--自动化隔离测试)|
|第三阶段独立验收|[本轮结论](docs/phase3-final-acceptance.md) · [逐项证据](docs/phase3-final/cases.md) · [演示手册](docs/phase3-final/demo.md) · [模型误差与防护](docs/phase3-final/model.md)|
|第三阶段演练|[开发、四端验收和比赛流程](docs/phase3.md) · [离线模型报告](docs/phase3-evaluation/index.html) · [逐例数据](docs/phase3-evaluation/cases.csv)|
|2 号独立验收|[首次接手与任务书](docs/team/02-review.md) · [复制给 Codex 的完整指令](docs/team/02-codex.md)|
|3 号推理适配|[独立推理工程](inference/README.md) · 激活含 Pydantic 的环境后运行 `sh inference/check.sh`|
|负责人及四端开发|[职责、共同基线与分支](docs/team/README.md) · [负责人观察与待核查问题](docs/observations.md)|
|先看业务|[一名患者的经历及权限矩阵](docs/business.md) · [T1 至 T6 操作手册](docs/phase2-acceptance.md)|
|再看工程|[服务和代码入口](docs/architecture.md) · [逻辑关系与迁移](docs/database.md) · [运行与验证](docs/development.md)|
|追查历史|[迁移前业务清单及 CORE-001 分批测试记录](docs/phase2-history.md) · [协作规范](AGENTS.md)|

准备好依赖后，日常修改运行 `sh scripts/check.sh quick`。提交前运行 `sh scripts/check.sh full`，有交互改动接着运行 `sh scripts/check.sh browser`。三条命令都可以在没有 GPU 和模型的环境使用。

## 启动一次本机演练

先按[运行手册](docs/development.md)准备依赖。在仓库根目录执行

```bash
. .venv/bin/activate
(cd frontend && npm run build)
python -m scripts.demo --port 18182
```

终端私下输入临时口令，打开 [四端登录](http://127.0.0.1:18182/)。医生 `doc`，护士 `nurse`，管理员 `manager`，患者在页面注册。先做 T1。按 Ctrl+C 销毁本轮临时库。持久化开发需按手册模式 C 单独建库，当前没有一键持久化入口。仅用虚构内容，禁止输入真实病历、联系方式或日常口令。

第一阶段 MSW 交互保留在 `frontend`。测试提供方只用于工程回归。旧主线可通过 `archive/pre-v4-phase1` 和 `archive-pre-v4-phase1` 查询。保留[上游许可证](LICENSE.md)、[前端许可证](frontend/LICENSE)和[第三方资源声明](frontend/public/licenses/README.txt)。
