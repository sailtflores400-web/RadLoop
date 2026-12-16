#!/usr/bin/env bash
set -euo pipefail
: "${RADLOOP_MODEL_DIR:?请提供本地模型目录的绝对路径}"
[[ "$RADLOOP_MODEL_DIR" = /* && -r "$RADLOOP_MODEL_DIR/config.json" ]] || { echo '需要含 config.json 的本地模型目录' >&2; exit 2; }
export HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1
exec python3 -m sglang.launch_server --model-path "$RADLOOP_MODEL_DIR" \
  --served-model-name radloop-local --host 127.0.0.1 --port 30000
