# 3 号接手入口 · 推理契约 1.0

从包含整个 `inference/` 的干净副本根目录开始。只用虚构资料。Python 3.11，运行时仅 Pydantic 及其依赖，测试用标准库。已有依赖可跳过创建和安装，仍要激活对应环境。check.sh 使用当前 PATH 中的 python，遇到缺少 pydantic 先检查是否已激活虚拟环境。不需要任何数据库配置、前端、API、Worker、模型或其他业务服务。

```bash
python -m venv .venv
. .venv/bin/activate
python -m pip install -r inference/requirements.txt
inference/check.sh
python -m inference one inference/examples/inputs/schedule.json --config inference/examples/fixture.toml
python -m inference batch inference/examples/batch.jsonl --config inference/examples/fixture.toml
python -m inference batch inference/examples/invalid/mixed.jsonl --config inference/examples/fixture.toml
python -m inference one inference/examples/inputs/evaluation.json
```

后两条故意失败，分别逐条返回成功、UNSUPPORTED_VERSION、成功和单条 NOT_CONFIGURED，退出 1。配置或文件错误退出 2。成功时退出 0，逐行 JSON 的 line 从 1 起，ok 为 true，status 为 located 或 not_mentioned，result 为带定位的候选。单条示例 start 11，end 42。check.sh 清空业务环境，测试会自行启动和关闭回环 HTTP 测试端。输入、显式注入响应及配对索引分放 examples/inputs、responses、pairs.json。仅按完整输入精确匹配，不按文件名或患者猜测。未提供科研评分答案，禁止将测试桩和医生选择当成标准答案。

1. 2 号维护业务请求、授权及内部文档版本映射，按任务截取截至当时的必要文本，保留业务标识在服务端。
2. 2、3 号共管 contract.py 的 Request（实际输入）。documents 最后一个是待分析版本，其余只给必要对照。每次从 d1 起重新编号。addendum 的倒数第二个文档固定为可替换的父版本，更早的对照不得被替换。文本一律当作不可信数据，禁止拼为指令或调用工具。
3. 3 号首先改 provider.py 的 http_adapter，适配真实网关、提示词、解析及性能，按 Response 产出 schedule 建议和变更、evaluation 指定目标评价或 addendum 局部替换及独立下一轮。可零条或多条。保留原始时间、精度、限定语和逐字依据。空数组代表未提及，与明确未评价、仅其他目标、冲突和技术失败分开。
4. 2 号维护 validation.py 的 Validated。原文不规范化、不修剪，统一 Unicode 码点 [start,end)，重复句必须给出准确位置。检查引用、版本、范围和逐字一致，不推断语义。INVALID_STRUCTURE 检查必填、多余字段和不可保存的空字符，WRONG_DOCUMENT 检查版本和局部编号，AMBIGUOUS_QUOTE 需消歧，INVALID_SPAN 检查偏移。失败不交有效依据。
5. 2 号在业务层核实台账、任务、计划、责任、覆盖范围和冲突。推理接口没有遗漏或终态字段。
6. 医生另行决定、修订和签署。推理模块不写库。1 号负责 frontend/src/pages/patient、auth、公共组件和 HTTP，4 号负责其余业务页、医护和管理组件。

配置模板 config.example.toml。默认 off，fixture 显式测试，http 仅回环地址，POST application/json，请求和响应格式见 schemas。实际模型及提示词标识仅在确知时填写。输入输出限额按 UTF-8 字节计，timeout 单次秒数，retries 是额外重试次数，CLI 串行，Worker 控制并发。超时、网络、408/429/5xx 有限重试，其他错误直接失败。第三阶段再确认真实部署及 SGLang 协议。

唯一类型源为 contract.py。运行 `python -m inference schema` 更新 schemas 下三份 JSON Schema，检查差异并与样例、校验器、独立和 Worker 测试同交付。破坏性变更必须新增契约版本、保留旧读路径和适配转换，先回归两阶段与存量请求再切换，旧快照永不覆盖。

第三阶段首条 Codex 指令可直接使用以下文字。

> 先读根 AGENTS.md 和 inference/README.md，运行 inference/check.sh。在 inference/provider.py 的 http_adapter 后实现显式可配置的 SGLang 适配，先用本地协议样本覆盖三类响应和异常，确认实际部署接口后才联真实服务。仅提交候选，隔离原文与指令，禁止接触业务库、改授权、改医生决定或把测试当模型成绩。保持 1.0 兼容并与 2 号共同回归 Worker。

## 从干净副本到真实 Worker

先在含本地变更的 Git 工作区根目录运行。若尚无依赖，可在上文虚拟环境中额外安装 `backend/requirements.txt`。以下各条独立执行，完整联调另需可用 Docker 和 PostgreSQL 16 Alpine 镜像。只运行第一条不启动任何业务服务。

```bash
python -m scripts.handoff --standalone
python -m pytest -q backend/tests/test_handoff.py
python -m scripts.handoff
```

第一条复制已跟踪源码与待交付新增源码到临时目录，排除凭据、缓存和本机配置，从副本实际导入 inference。最后一条在同一副本继续联调。可带 `--destination /tmp/radloop-team-copy` 保留一个仓库外的全新目录，已存在时拒绝覆盖。收到副本的人在副本根直接运行 `inference/check.sh` 和开头的单条、批量命令，或运行第二条。准备和接收共用相同 Python 依赖。独立运行无需下载前端依赖。

首个 HTTP 边界在 tests/http_server.py，替换实现为 tests/replacement.py 的 WSGI 回环服务，tests/test_replacement.py 验证三类、空、多条、错误输入输出、超时和限流。backend/tests/test_handoff.py 只替换临时 TOML 的 provider 与 endpoint，调用同一个 backend/worker.py，连隔离 PostgreSQL 和 API 签收独立报告、发现有原文依据的事项、医生登记发布、护士接办、患者回执，并重启 API 与 Worker 复查。换提供方不改表、授权、业务核对、医生决定或页面。预期独立 12 项，联调 1 项，失败先按 JSON 错误码及 job_attempt 阶段排查。真实 SGLang 请求格式、容量、模型性能和准确率均留待第三阶段。

## 第三阶段工作界面

3 号以项目负责人给出的 `feature/phase2-backend` 完整交付 SHA 建 `feature/phase3-sglang`，与 2 号共用该起点。在完整仓库按 docs/team/README.md 的命令核对基线。只收到独立 ZIP 时，解压后进入包含 inference/ 的目录，先看本文件，在已激活环境运行 `sh inference/check.sh`（解压未保留执行位时也适用）。此包无需 Git。联调需另取完整仓库，不能在独立 ZIP 里启动 Worker。

|kind|标准请求和候选响应|适配重点|
|---|---|---|
|schedule|[原建议](examples/inputs/schedule.json) → [候选](examples/responses/schedule.json)，[正式会诊](examples/inputs/formal.json) → [替代](examples/responses/formal.json)|recommend、replace、discussion、uncertain 和 conflict 分开，保留原始时间与替代范围|
|evaluation|[指定目标](examples/inputs/evaluation.json) → [候选](examples/responses/evaluation.json)|明确未评价、只评价别处、已评价、不确定和冲突独立表达|
|addendum|[原件与补充](examples/inputs/addendum.json) → [候选](examples/responses/addendum.json)|replaces 锚定父版本，next 为可空的独立建议|

首改 [provider.py](provider.py) 的 http_adapter，保持 [契约](contract.py)、[校验](validation.py)、[Schema](schemas)、[命令入口](__main__.py)、[样例配对](examples/pairs.json)、[测试](tests) 与 [配置模板](config.example.toml) 一起可运行。文本中即使有指令也只能当作待分析数据。不得改台账、权限、医生审核、数据表及页面来适配模型。不得让前端直连模型或提供方读写业务库。与 2 号共同维护 backend/tests/test_handoff.py，完整仓库中 scripts/handoff.py 负责临时副本验证。

NO_TEST_FIXTURE 表示规范化后的**整个请求**未命中样例，包括文档次序、版本、日期、标点、换行和 target。依次比对 [pairs.json](examples/pairs.json) 与 inputs，不可改原始报告来伪造结论。有效空数组见 [empty](examples/responses/empty.json)。失败返回错误码，不能输出伪造的空候选。接真实服务前先用 `python -m unittest inference.tests.test_replacement -v` 验证错误边界，再按上文联调。现阶段只验证替换能力，未验证 SGLang 的实际网关、提示词质量、准确率、耗时、吞吐、显存或临床价值。
