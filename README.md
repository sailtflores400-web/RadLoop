<h1 align="center"><img src="frontend/public/logo.svg" width="28" alt=""> RadLoop 影迹</h1>

<p align="center"><strong>医学影像随访协作系统</strong><br>
谁在跟进？复查评价了原病灶吗？</p>

<p align="center">
  <a href="#一次随访">案例</a> · <a href="#四端协作">四端</a> · <a href="#ai-与原文">AI 核查</a> · <a href="#快速开始">快速开始</a> · <a href="#架构与开发">架构</a>
</p>

影迹把报告中的复查建议、护士跟进记录和患者交回的材料放在同一轮随访中。医护能查到**哪条建议可能漏登、谁在负责、结案依据是哪句原文**。患者能看到下一步该做什么。

> 仅供虚构案例演练。处理文字报告，不用于读片或诊断。

![医生核查详情。左侧高亮签署原句，右侧核对随访目标、复查时间和执行台账](docs/assets/readme/doctor-ledger.png)

左侧原句建议九月复查。右侧显示，已核实的台账覆盖九月，却找不到相应任务。医生看到「疑似漏登」后可回查原文。

## 一次随访

**患者已上传复查材料，为什么还要补证？**

一位虚构患者需要复查右肺上叶结节。护士核对后递交的材料写着「本周胸部 CT 已做完，纸质资料由门诊统一分发，稍后凭条码领取」。医生还不知道这处结节有无变化。

1. **补证**　流程记录无法通过目标核实，护士继续负责，患者看到应补的内容。
2. **完成**　患者补交报告，写明与原片对照未见增大。医生核实目标、原件和补充报告的原句，再确认本轮完成。
3. **更正**　补充件的长径从 5.6 mm 更正为 5.8 mm。旧结论暂停公开，原决定存档，主管医生复核后再公开更新结果。

<p align="center">
  <a href="docs/assets/readme/request.png"><img src="docs/assets/readme/request.png" width="30%" alt="患者收到针对原目标的补证要求"></a>
  <a href="docs/assets/readme/approved.png"><img src="docs/assets/readme/approved.png" width="30%" alt="患者看到医生确认的正式结论"></a>
  <a href="docs/assets/readme/paused.png"><img src="docs/assets/readme/paused.png" width="30%" alt="更正后显示原结果已暂停使用"></a>
</p>

<details>
<summary>展开查看医生核实的两句原文</summary>

![医生在审核记录中核对补充报告和原计划的依据，核实后仍需确认本轮完成](docs/assets/readme/doctor-evidence.png)

</details>

## 四端协作

```mermaid
flowchart TD
    R[医生核实建议并确认计划] --> T[医生登记任务并分派]
    T --> N[护士签收并跟进]
    T --> P[医生发布安排]
    P --> U[患者确认收到并上传]
    U --> C[护士核对并递交]
    N --> C
    C --> V{医生核实原目标}
    V -->|要求补证| S[患者补充材料]
    S --> C
    V -->|核实通过| D[医生确认本轮完成]
    D --> F[患者查看正式结果]
```

| 角色 | 能办理什么 | 权限与责任 |
| --- | --- | --- |
| 医生 | 核实建议、登记任务、发布安排、补证与结案 | 负责本人主管的档案，新一轮建议单独审核和登记 |
| 护士 | 签收、联系、协调改期、核对材料、交接 | 接班人签收前由原护士负责，任务结束后失去详情权限 |
| 患者 | 确认收到、反馈、申请改期、上传和补交 | 可查看本人公开的安排、每轮收件进度和结果。收件不开放院内正文 |
| 管理员 | 管理人员授权、查看科室统计、运行状态与脱敏审计 | 无医疗审核权限，不能查看报告正文 |

[护士工作台](docs/assets/readme/nurse-worklist.png) · [管理员推理监控](docs/assets/readme/admin-inference.png) · [医生查看历轮证据](docs/assets/readme/doctor-rounds.png) · [业务手册](docs/phase4-followup.md)

### 登记后发现填错了怎么办？

从患者「我的随访」进入对应轮次，选择「反馈登记或材料问题」。请分清整次检查、具体报告版本、任务关联和本轮目标。普通咨询走「就本轮联系医护」。医护可先答复进度，确认解决后才结束跟进。若同一次检查缺页，可按要求补交。医生要求补证时遇到多份报告，须明确选择报告号和版次。

医生审核时可查看护士本次送审说明及材料版本。影响依据的未决争议会提示在相关轮次，主管核实并明确解决后才能完成。结案后，若报告更正影响本轮依据，原结果暂停公开。若新版本有争议，请从复核弹窗回到原轮次核实并解决反馈，再重新打开待办复核。全部相关复核完成后，患者才能看到更新结果。转主管后，患者仍能区分现任主管和当时的审核医生。

新选附件可在本地预览。保存或提交前移除即可取消选择。如果上传中途失败，保留标为「已暂存」的文件，按「上传失败」的原因处理问题文件，保留「尚未尝试」的文件，在原表单重试可复用成功件。退出或刷新后需重新选择，已上传的内容仍在服务器。

<p align="center">
  <a href="docs/assets/readme/registration-feedback.png"><img src="docs/assets/readme/registration-feedback.png" width="38%" alt="患者在对应轮次反馈医院或检查日差异"></a>
  <a href="docs/assets/readme/retry-files.png"><img src="docs/assets/readme/retry-files.png" width="38%" alt="第二份材料格式错误，第一份保留暂存状态"></a>
</p>

反馈和补交都不会改写已登记的医院、日期或任务归属。详见[纠错与材料核对](docs/phase4-followup.md#登记差异与附件重试)和[版本记录](CHANGELOG.md)。

## AI 与原文

本机模型通过 SGLang 从报告文字里提取候选，包括复查目标、时间、条件和评价原句。系统回到对应的签署版本定位引文，再核对计划、执行台账和任务。**原句高亮只说明能定位这段文字。**

- 有候选时核对上下文、其他目标及未高亮的段落。同一核查事项有多份依据时，医生按报告号和版次选择实际依据，核实后决定是否登记和发布。
- 没提取到候选时，建议仍可能存在。医生可从「待办事项」查看原件。模型故障或关闭推理时，也能从档案人工制定计划。
- 核实与结案时服务端检查有效材料、目标和原句。其他目标的变化、预约进度或明确未评价都不能代替本轮依据。

[查看受控漏提示例](docs/assets/readme/doctor-review.png) · [96 份虚构报告的漏提对照与限制](docs/phase4-comparison.md)

## 快速开始

三种模式都需要 Node.js 24 和 npm。演练前请确认端口空闲，用独立浏览器配置文件打开。

| 想做什么 | 选择 | 还需要 |
| --- | --- | --- |
| 看四端界面 | [Mock 预览](#mock-预览) | 现代浏览器 |
| 用独立数据库办理一轮 | [真实后端](#真实后端) | Python 3.11、Docker |
| 验证真实提取 | [本机 SGLang](#本机-sglang) | 真实后端和本机模型服务 |

本仓库为私有项目，请先取得读取权限并完成 GitHub 认证。首次克隆后，从仓库根目录执行所选模式的命令。

```bash
git clone https://github.com/sailtflores400-web/RadLoop.git
cd RadLoop
(cd frontend && npm ci)
```

[4.0.1](CHANGELOG.md) 使用数据库迁移 `0010`。从 4.0.0（`0009`）升级前，请先[在备份副本验证迁移和恢复](docs/database.md)，配套更新服务端、Worker 和前端。API 版本仍为 `1.1.0`。

复现指定版本时，可在新克隆中先执行 `git switch --detach v4.0.1` 或 `git switch --detach v4.0.0`，再安装前端依赖。使用正式源码 ZIP 时，从解压目录执行 `(cd frontend && npm ci)` 即可继续。

### Mock 预览

```bash
(cd frontend && npm run dev)
```

打开 [Mock 登录页](http://127.0.0.1:15174/)，选「演示体验」切换身份。模拟数据保存在当前浏览器，需支持 Service Worker 和 IndexedDB。此模式不连接业务库和模型。

### 真实后端

在 Linux 或 WSL 准备 Python 3.11 和能启动 `postgres:16-alpine` 的 Docker。使用正式构建，默认未配置推理，无需 GPU。

```bash
python3.11 -m venv .venv
. .venv/bin/activate
python -m pip install -r backend/requirements.txt
(cd frontend && npm run build)
python -m scripts.demo --port 18482
```

1. 在终端按提示设置 12–64 字符的临时员工口令。为每个身份新开标签页，从[登录页](http://127.0.0.1:18482/)进入。
2. 医生 `doc` 先建虚构档案与随访目标。患者用虚构号码注册，凭医生签发的绑定码关联档案。
3. 医生确认计划、登记任务、分派并发布。护士 `nurse` 签收，管理员 `manager` 查看统计与审计。按 [T1 演练](docs/phase2-acceptance.md)继续上传、补证和结案。

按 **Ctrl+C** 停止，临时数据库随之销毁。[需要保留数据时另建持久化开发环境](docs/development.md#c--单人持久化开发)。

### 本机 SGLang

完成[真实后端](#真实后端)的依赖安装与构建，启动命令换成下方带配置的版本。另需兼容 GPU、单独的 SGLang 环境及权重。已有匹配服务时跳过模型启动。

<details>
<summary>展开本机单卡启动示例</summary>

在独立模型环境中，把 `MODEL_DIR` 设为本地 [DaisyRose-27B-NVFP4](https://huggingface.co/RadixArk/DaisyRose-27B-NVFP4) 权重目录。下列参数来自本项目演练环境，其他设备需自行核对兼容性。

```bash
python -m sglang.launch_server \
  --model-path "$MODEL_DIR" --served-model-name DaisyRose-27B-NVFP4 \
  --host 127.0.0.1 --port 30000 --tp-size 1 \
  --context-length 4096 --max-running-requests 1 --max-total-tokens 8192 \
  --chunked-prefill-size 1024 --mem-fraction-static 0.90 \
  --model-loader-extra-config '{"enable_multithread_load":false}' \
  --kv-cache-dtype fp8_e4m3 --attention-backend flashinfer \
  --fp4-gemm-backend flashinfer_cudnn --disable-flashinfer-autotune \
  --disable-decode-cuda-graph --disable-prefill-cuda-graph \
  --watchdog-timeout 900 --reasoning-parser qwen3 --tool-call-parser qwen3_coder
```

</details>

确认服务清单包含 `DaisyRose-27B-NVFP4`。将[示例 TOML](inference/README.md#本机-sglang-适配与验收)保存到仓库外的 `~/radloop-sglang.toml`。在仓库根目录执行以下命令。

```bash
. .venv/bin/activate
curl --fail --max-time 5 http://127.0.0.1:30000/v1/models
python -m scripts.demo --config "$HOME/radloop-sglang.toml" --port 18483
```

打开[模型演练入口](http://127.0.0.1:18483/)，按[实机案例](docs/phase3-final/demo.md)录入原件。管理员可在「AI 推理中心」核对调用与返回统计。模型清单已核实但近五分钟没有完成的推理时，页面显示「待验证」。详见[运行状态说明](docs/development.md#核对人员导入和运行状态)。退出演练不会停止独立模型服务。

## 架构与开发

```mermaid
flowchart TD
    U[四端浏览器] -->|同源 HTTP| A[FastAPI]
    A <-->|业务读写| P[(PostgreSQL)]
    W[独立 Worker] <-->|作业与候选| P
    W <-->|提取请求与响应| M[本机 SGLang]
```

- 前端使用 React、TypeScript、Arco Design、TanStack Query 与 Zod。Mock 仅在开发环境启用。
- 后端用 SQLAlchemy 管理事务，Alembic 管理迁移。服务端复验权限、责任和证据版本。浏览器不直连模型，模型服务不访问业务库。

[业务与授权](docs/business.md) · [架构](docs/architecture.md) · [数据库](docs/database.md) · [OpenAPI](frontend/contracts/openapi.yaml) · [工程回归](docs/development.md#d--自动化隔离测试) · [团队协作](docs/team/README.md)

按[运行手册](docs/development.md)准备 Playwright 后，可运行 `sh scripts/check.sh full` 和 `sh scripts/check.sh browser`。真实模型另做[本机验收](docs/phase3.md)。

## 限制与许可

RadLoop 是 Zero-to-SGLang Hackathon 演示项目。模型和原文校验可能漏判或误判，尚未验证临床有效性。请勿输入真实病历、联系方式或日常口令。

源码保留[根目录 MIT 许可证](LICENSE.md)和[前端 MIT 许可证](frontend/LICENSE)各自的版权声明。字体、图标和依赖见[第三方声明](frontend/public/licenses/README.txt)。仓库不含模型权重，模型遵循各自许可。
