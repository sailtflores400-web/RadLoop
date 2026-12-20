# RadLoop · 影迹

**医学影像随访协作系统**

报告建议复查，有人建任务了吗？患者做了检查，结果回答了原来的问题吗？影迹把签署原件、执行记录和医生决定按随访目标和轮次组织起来，让医生、护士和患者知道这一轮走到了哪一步。

[病例](#一次随访) · [四端](#四端协作) · [核查](#ai-与人工核查) · [实验](#实验结果) · [启动](#快速开始)

仅供虚构病例演练，处理文字报告，不用于读片或诊断。

![医生查看同一目标的两轮安排、已登记检查、原始依据、计划变化、责任和两个版本的回执](docs/assets/readme/doctor-rounds.png)

*虚构方女士的第一轮已完成。右侧是同一目标的两轮随访，下一轮仍待分派。左侧保留了计划变更和签署原句。点击截图可放大。*

## 一次随访

**患者已经做了胸部 CT，也交了报告，医生为什么还要补证？**

1. **从原建议找到任务缺口**　一月报告建议九月复查右肺上叶结节。起初台账只覆盖到八月。医生查实来源并补全覆盖期后，系统仍未找到匹配任务，才提示「疑似漏登」。医生确认计划、登记任务、分派护士并发布。
2. **确认谁在跟进**　护士签收，患者确认收到。医生调整携带材料的要求，旧版撤回，患者确认新版。患者希望从 9 月 10 日改到 12 日。护士交接后，新责任人接着办完改期。
3. **回到原目标**　复查报告写着“左肺下叶条索影与前相仿。右肺上叶结节本次未评价。”护士核对材料后交给医生。演练中故意用第二句确认已评价，服务端拒绝了提交。医生要求补证。
4. **凭补充件作决定**　患者补交了明确对照右侧结节的文字。医生核实原句和目标，确认本轮完成。补充件里的次年三月建议单独审核，另行登记。下一轮还未发布。

```mermaid
flowchart TD
    A[核实建议与已有安排] --> B[医生确认并登记]
    B --> C[护士跟进]
    B --> D[医生发布安排]
    D --> E[患者确认并上传]
    C --> F[护士核对材料]
    E --> F
    F --> G{医生核实原目标}
    G -->|需要补证| H[补交材料]
    H --> F
    G -->|证据充分| I[医生确认完成]
```

本次演练用过去的检查日期验证逾期跟进。检查日期、操作时间和医生完成时间分别记录。

## 四端协作

- **医生**　对照签署原件、历轮证据和计划变化，决定是否登记、发布、补证和结案。主管关系转交后，原主管失去访问权。
- **护士**　签收、联系并跟进逾期、改期和补证。交接被接受前，责任仍在原护士。
- **患者**　查看本人获准的安排和进度，确认收到、反馈或上传。有多项安排时选定对应任务。
- **管理员**　维护账号和权限，查看系统运行、推理和审计记录，无医疗审核权限。

### 患者从收到安排到查看结果

<p align="center">
  <a href="docs/assets/readme/patient-confirm.png"><img src="docs/assets/readme/patient-confirm.png" width="228" alt="患者确认新版安排，查看本轮护士和复查要求"></a>
  <a href="docs/assets/readme/patient-supplement.png"><img src="docs/assets/readme/patient-supplement.png" width="228" alt="改期后，医生要求补充右肺上叶结节的对照评价"></a>
  <a href="docs/assets/readme/patient-result.png"><img src="docs/assets/readme/patient-result.png" width="228" alt="本轮已完成，查看主管医生确认的结果"></a>
</p>

<details>
<summary>医生核查 · 有建议，为什么一开始不能说漏登？</summary>

台账是按目标核实的执行记录。覆盖到八月时，无法排除九月另有安排。下图中医生已核实来源和覆盖期，系统仍未匹配到有效任务，才提示「疑似漏登」。最终决定由主管医生作出。

![左侧原件高亮九月复查原句，右侧显示来源、核实人、覆盖范围和待审核的疑似漏登](docs/assets/readme/doctor-ledger.png)

</details>

<details>
<summary>护士工作台 · 同一任务既逾期又有改期申请</summary>

工作台按任务列出患者、目标和轮次。点开具体改期申请可回到对应任务，点击「待协调」可集中看还没办理的申请。预约栏保留已登记的日期，申请中的日期单独显示。

![护士看到已约 9 月 10 日的检查、申请改到 12 日和逾期待跟进提示](docs/assets/readme/nurse-worklist.png)

</details>

<details>
<summary>管理员 · 为什么只调用了三次模型，却核对了十八次？</summary>

原始报告、复查报告和补充件各调用一次本机 SGLang。台账、计划和责任变化后，Worker 可用已保存的候选重新核对业务事实。监控中的成功返回数不能判断建议是否完整。

![AI 推理中心区分提取尝试、模型返回、候选保存和业务核对](docs/assets/readme/admin-inference.png)

</details>

## AI 与人工核查

**AI 从文字里提取候选，医生核对原件并作决定。** 系统不会因一条候选自动登记任务、发布安排或结案。在医生「待办事项」或「AI 智能核查」中可留空关键词，逐份检查可见原件。

| 医生所见 | 下一步 |
| --- | --- |
| 没有候选 | 在「待办事项」打开「未提取到候选的报告」，查清当前建议有没有混在历史记录中 |
| 已有候选 | 打开「已提取候选的报告」，点「定位原句」，按目标对照原件、计划、条件和时间范围 |
| 资料不足 | 查清目标和来源、记录覆盖期间，再判断是否疑似漏登 |
| 推理失败或关闭 | 从「处理失败的报告」或患者档案打开原件，点击「人工制定计划」 |

![受控漏项，原文有二月和五月两项建议，右侧候选只有二月的一项](docs/assets/readme/doctor-review.png)

上图是另一份**人工制造漏项**的测试报告。高亮只标明候选引用的位置。医生还要查看下一行的五月建议，核对左侧目标是否已有安排，再决定是否另办。参见[核查、交接和补证手册](docs/phase4-followup.md)。

## 实验结果

预先冻结 32 份开发报告和 96 份独立验证报告。对验证集使用 DaisyRose-27B-NVFP4 与 v7 提示词，每份实际生成一次。匹配到 89 项建议中的 86 项，加上动作、限定语、时间精度和引文后严格匹配 83 项。60 份有建议的报告中，3 份按预设规则计为全漏。其中 1 份返回空答，另 2 份提到了目标和时间，检查名称匹配失分。26 份多项报告中没有观察到部分漏提。

把同一批报告按四种方式排序，分别为 **A 原有列表、B 关键词、B+ 扩展关键词、C 原文覆盖原型**。首行统计前 10 份中有几份漏提，后两行是达到相应找回量需要打开的报告数。

| 查看结果 | A | B | B+ | C |
| --- | ---: | ---: | ---: | ---: |
| 前十命中 | 0 | 0 | 0 | 1 |
| 首次命中 | 30 | 22 | 25 | 10 |
| 找齐 3 份 | 70 | 81 | 80 | 70 |

**没有启用 C。** 它把唯一的空答漏提提前到第 10 份，但另外 9 份提示是误报。找齐 3 份要看 70 份，与 A 相同。开发组没有达到选择性复推 D 的试验条件。四种查看方式共用 96 次模型首答，累计 60,737 token。产品保留 v7 和人工复核。打开量只衡量潜在查看负担，未测量医护用时或临床效果。[完整实验与历史 50、200、500 份对照](docs/phase4-comparison.md)

## 系统架构

```mermaid
flowchart TD
    U[四端浏览器] -->|同源 HTTP| A[FastAPI]
    A <-->|业务读写| P[(PostgreSQL)]
    W[独立 Worker] <-->|作业与核对| P
    W <-->|提取与校验| M[本机 SGLang]

```

- 前端使用 React、TypeScript、Arco Design、TanStack Query 和 Zod。OpenAPI 描述业务契约，Mock 仅在开发环境启用。
- 后端用 SQLAlchemy 管理事务，Alembic 管理迁移。服务端重查权限、责任、状态、版本和幂等键。
- Worker 可以在未配置模型时运行。浏览器不直连模型，模型服务不访问业务库。

## 快速开始

请只使用虚构资料，在独立的浏览器环境中演练。首次访问私有仓库需先取得读取权限并完成 GitHub 认证。按以下命令克隆，后续操作从仓库根目录开始。

```bash
git clone https://github.com/sailtflores400-web/RadLoop.git
cd RadLoop
```

- [真实后端](#真实后端)　从零办理一轮随访，验证权限和状态变化。
- [Mock 预览](#mock-预览)　用浏览器中的模拟数据体验四端。
- [本机 SGLang](#本机-sglang)　接入本地模型，核对真实提取结果。

### 真实后端

在 Linux 或 WSL 中准备 Python 3.11、Node.js 24、npm 和可启动 `postgres:16-alpine` 的 Docker。无需 GPU。运行最后一条命令时，按终端提示设置 12–64 字符的临时员工共用口令，输入不会回显。

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r backend/requirements.txt
(cd frontend && npm ci && npm run build)
python -m scripts.demo --port 18482
```

1. 脚本迁移临时库，准备虚构员工，启动 API 和 Worker。默认未配置推理。打开[登录页](http://127.0.0.1:18482/)或检查[服务就绪](http://127.0.0.1:18482/ready)。
2. 为不同身份分别新开标签页，从登录页进入。医生 `doc` 新建患者档案、建立目标、录入签署报告，人工确认计划、登记、分派并发布。护士 `nurse` 签收并跟进，管理员 `manager` 查监控。
3. 初始无患者。在患者注册页填入档案中的虚构姓名和手机号，获取隔离验证码并注册。在医生端档案页「签发或重领绑定码」，患者用档案编号和绑定码确认绑定。按[标准案例 T1](docs/phase2-acceptance.md)继续。
4. 按 **Ctrl+C** 停止演练，销毁本次临时数据库。跨次保留数据请按[持久化开发说明](docs/development.md#c--单人持久化开发)单独准备。

### Mock 预览

准备 Node.js 24、npm 和支持 IndexedDB 与 Service Worker 的浏览器。运行命令后打开[开发登录页](http://127.0.0.1:15174/)，选择「演示体验」。按 Ctrl+C 停止，模拟数据仍保存在该浏览器和站点。Mock 不连接真实后端和模型。

```bash
(cd frontend && npm ci && npm run dev)
```

### 本机 SGLang

先完成真实后端的依赖安装与构建，停止上一轮隔离演练。另备兼容 GPU、权重和独立的 SGLang 环境。以下为本轮单卡环境的参数，其他硬件请核对兼容性。已有匹配服务可直接进入终端二。详见[推理手册](inference/README.md#本机-sglang-适配与验收)。

<details>
<summary>终端一 · 启动本机模型服务</summary>

在单独的 SGLang 环境中把 `MODEL_DIR` 设为本地 [DaisyRose-27B-NVFP4](https://huggingface.co/RadixArk/DaisyRose-27B-NVFP4) 权重目录后运行。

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

**终端二**　在 RadLoop 仓库根目录检查服务，确认清单包含 `DaisyRose-27B-NVFP4`。

```bash
curl --fail --max-time 5 http://127.0.0.1:30000/v1/models
```

再将临时配置交给后端。

```bash
. .venv/bin/activate
CFG=$(mktemp /tmp/radloop-XXXXXX.toml)
cat > "$CFG" <<'TOML'
provider = "http"
protocol = "sglang"
endpoint = "http://127.0.0.1:30000/v1/chat/completions"
model = "DaisyRose-27B-NVFP4"
prompt = "radloop-extract-v7"
timeout = 60.0
retries = 0
concurrency = 1
max_input = 64000
max_output = 64000
TOML
python -m scripts.demo --config "$CFG" --port 18482
```

在[同一入口](http://127.0.0.1:18482/)按[实机示例](docs/phase3-final/demo.md)录入原件，管理员在「AI 推理中心」核对实际返回。退出后执行 `rm -f -- "$CFG"` 清理临时文件。演练脚本不负责停止独立模型服务。

## 开发与验证

按[测试手册](docs/development.md#d--自动化隔离测试)准备 Playwright Chromium 和系统运行库。在仓库根目录激活 Python 环境、装好前端依赖后执行。

```bash
sh scripts/check.sh full
sh scripts/check.sh browser
```

[GitHub Actions](.github/workflows/radloop.yml) 对 PR 和 main 跑常规检查。手动勾选 `browsers` 可追加 Mock、人工、受控和故障测试。真实模型需单独做[本机验收](docs/phase3.md)。

| 想了解 | 从这里开始 |
| --- | --- |
| 工作流与角色 | [业务契约](docs/business.md) · [标准案例](docs/phase2-acceptance.md) · [本轮操作手册](docs/phase4-followup.md) |
| 维护工程 | [架构](docs/architecture.md) · [数据库](docs/database.md) · [OpenAPI](frontend/contracts/openapi.yaml) · [运行手册](docs/development.md) |
| 评估 AI | [推理契约](inference/README.md) · [历史验收](docs/phase3-final-acceptance.md) · [漏提对照](docs/phase4-comparison.md) |
| 协作 | [团队基线](docs/team/README.md) · [协作规则](AGENTS.md) · [工程审计](docs/engineering-audit.md) |

## 使用限制与许可

RadLoop 是 Zero-to-SGLang Hackathon 项目，限虚构资料的受控演示。处理文字报告，不读取 CT 图像作诊断。模型可能漏提、误提或混淆目标，文本规则无法穷尽自然语言。尚未验证临床有效性，请勿输入真实病历、联系方式或日常口令。

仓库保留[根目录 MIT 声明](LICENSE.md)和[前端 MIT 声明](frontend/LICENSE)。字体、图标、软件依赖和模型各有许可，参见[第三方声明](frontend/public/licenses/README.txt)。源码包不含模型权重。
