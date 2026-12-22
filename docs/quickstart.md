# 在本机体验 RadLoop

[返回项目首页](../README.md) · [病例与模型输出](case.md)

以下命令使用 Node.js 24 和 npm。演练前请确认端口空闲，用独立浏览器配置文件打开。

| 想做什么 | 选择 | 还需要 |
| --- | --- | --- |
| 看四端界面 | [Mock 预览](#mock-预览) | 现代浏览器 |
| 用独立数据库办理一轮 | [真实后端](#真实后端) | Python 3.11、Docker |
| 验证真实提取 | [本机 SGLang](#本机-sglang) | 真实后端和本机模型服务 |

以下命令复现原仓的完整工程，可直接公开克隆。新开发请从 [backend 三仓联调](https://github.com/RadLoop-Team/backend#快速开始)开始。

```bash
git clone https://github.com/sailtflores400-web/RadLoop.git
cd RadLoop
(cd frontend && npm ci)
```

[4.0.1](../CHANGELOG.md) 使用数据库迁移 `0010`。从 4.0.0（`0009`）升级前，请先[在备份副本验证迁移和恢复](database.md)，配套更新服务端、Worker 和前端。API 版本仍为 `1.1.0`。

复现指定版本时，可在新克隆中先执行 `git switch --detach v4.0.1` 或 `git switch --detach v4.0.0`，再安装前端依赖。使用正式源码 ZIP 时，从解压目录执行 `(cd frontend && npm ci)` 即可继续。

## Mock 预览

```bash
(cd frontend && npm run dev)
```

打开 [Mock 登录页](http://127.0.0.1:15174/)，选「演示体验」切换身份。模拟数据保存在当前浏览器，需支持 Service Worker 和 IndexedDB。此模式不连接业务库和模型。

## 真实后端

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
3. 医生确认计划、登记任务、分派并发布。护士 `nurse` 签收，管理员 `manager` 查看统计与审计。按 [T1 演练](phase2-acceptance.md)继续上传、补证和结案。

按 **Ctrl+C** 停止，临时数据库随之销毁。[需要保留数据时另建持久化开发环境](development.md#c--单人持久化开发)。

## 本机 SGLang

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

确认服务清单包含 `DaisyRose-27B-NVFP4`。将[示例 TOML](../inference/README.md#本机-sglang-适配与验收)保存到仓库外的 `~/radloop-sglang.toml`。在仓库根目录执行以下命令。

```bash
. .venv/bin/activate
curl --fail --max-time 5 http://127.0.0.1:30000/v1/models
python -m scripts.demo --config "$HOME/radloop-sglang.toml" --port 18483
```

打开[模型演练入口](http://127.0.0.1:18483/)，按[实机案例](phase3-final/demo.md)录入原件。管理员可在「AI 推理中心」核对调用与返回统计。模型清单已核实但近五分钟没有完成的推理时，页面显示「待验证」。详见[运行状态说明](development.md#核对人员导入和运行状态)。退出演练不会停止独立模型服务。
