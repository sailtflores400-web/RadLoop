# 影迹 RadLoop · V3.12

基于 Arco Enterprise Admin 与 Fastro 的四人协作开发起点。默认打开工作人员登录，点击「前往患者登录」进入患者端。院内与患者共用一个正式应用，所有业务请求走 Fastro。仅用于虚构数据本地演示。

- [团队指南和四条 Codex 指令](RadLoop-Team-v3.12.md) · [任务卡](docs/team/README.md)
- [前端改哪儿](docs/frontend.md) · [后端与来源](docs/architecture.md) · [已验证范围](docs/build-checks.md)
- [产品目标](docs/PRD.md) · [验收登记](docs/team/acceptance.csv) · [接口](docs/team/interfaces.md)

## 第一次启动

在 WSL2 Ubuntu 的 Linux 家目录中解压或克隆，进入包含本文件的目录。准备 Bash、Git、curl、Python 3.11+、uv、Node 24（本次实测 24.24.0） 与 npm（脚本优先用 pnpm 8.15.9，否则用 npx 调用指定版本）、启用了 WSL 集成的 Docker 和 Compose v2。首次准备需联网获取 Python 3.11、锁定依赖及 postgres:16-alpine 镜像。项目使用独立 .venv，无需改 Conda 环境。确认 docker info 和 docker compose version 成功。

```bash
bash scripts/radloop.sh prepare
bash scripts/radloop.sh init
bash scripts/radloop.sh start
bash scripts/radloop.sh check
```

打开 http://127.0.0.1:15173/ 。接口文档在 http://127.0.0.1:18080/docs 。使用 127.0.0.1 保持同源。首次 init 在 .local/ui_demo-actors.json 生成随机演示账号，仅在本机私下查看。员工使用 username 与 password。患者使用 phone，点击获取验证码后查看 .local/inbox/ 对应文件，首次绑定输入 ticket 并二次确认。绑定票据过期时按下文另建演示库。不要提交、截图或分享这些文件。

分别开独立浏览器上下文。doctor_a 沿用预约补登记，manager_a 分派，nurse_a 签收并可交给 nurse_b 接收，doctor_a 发布，patient_a 绑定后确认收到并刷新。预置的是已有预约样例。公开患者注册、真实短信、报告自动发现、完整更正关系和真实模型仍待开发。管理员目前可查 API 就绪和本人身份。详见 [复用清单](docs/architecture.md)。

## 开发与恢复

- 停止用 bash scripts/radloop.sh stop，保留数据库。下次直接 start。改后端后 stop 再 start。改迁移后先 stop，再 init、start。init 会升级并检查迁移，只向空演示库写虚构种子。
- start 使用已构建的 dist。前端开发用 stop 后的 bash scripts/radloop.sh dev，更新产物用 bash scripts/radloop.sh build。前端源文件位于 frontend/src。
- bash scripts/radloop.sh worker 每次仅处理一个作业，空队列输出 IDLE。它是独立进程，模拟结果标有 simulation，start 不会启动常驻推理。模型准备见 scripts/sglang-local.sh、scripts/probe.py 和 docs/research.md。
- 端口冲突时先用原配置 stop，再在同一终端 export WEB_PORT=15174 API_PORT=18081 PG_LOCAL=15435，重新启动。同机多个工作区使用不同端口、目录和浏览器上下文。Compose 项目名按目录隔离。不要挪动已有 .local 或删除卷。
- 另开一套演示数据时先 stop，再 export LAB_DB=ui_demo2，执行 init 和 start，账号文件随库名变化。恢复默认库先 stop、unset LAB_DB 再 start。此操作不覆盖原库。若卷和 .local 配置不配对，保留原有文件，在新目录初始化。备份恢复演练按 S7 另库执行。
- 若本机已有完整 PostgreSQL 16 二进制，可在所有命令前统一 export RAD_PG_BIN=/实际的/bin目录，需含 initdb、pg_ctl、postgres。该模式用 .local/pg16 独立实例，普通 Linux 用户运行，不能跟 Compose 混用。只通过本机回环地址访问。诊断看 .local/api-端口.log、.local/vite.log，不对外分享原始日志。

## 测试

先停止开发服务。两项集成命令各建独立 trial 库并在退出时停服务，保留库供排查。测试从 01 开始，integration 在同一库按序追加 02、03。不要把旧库当干净样例。

```bash
bash scripts/check-team.sh
bash scripts/radloop.sh integration
uv venv .local/pw --python 3.11
uv pip install --python .local/pw/bin/python playwright==1.66.0 asyncpg==0.31.0
.local/pw/bin/python -m playwright install chromium
bash scripts/radloop.sh browser
```

有系统 Chromium 时可跳过最后的浏览器下载并 export CHROMIUM_BIN=/usr/bin/chromium。前端组件测试执行 (cd frontend && npx --yes pnpm@8.15.9 test)。完整业务验收见 docs/acceptance.md、docs/design.md、docs/team/verification.md。测试与未测范围见 [打包记录](docs/build-checks.md)。

## 来源与发布

Fastro 上游 MIT 声明见 LICENSE.md，来源与变更见 [记录](docs/architecture.md)。Arco Enterprise Admin 的 MIT 声明见 frontend/LICENSE。Fastro CLI 随工作区保留，勿重新裁剪或覆盖迁移。赛前基线与赛期提交分开，参赛规则待原始材料核实。仅供本机研发，勿接真实患者资料或对公网部署。
