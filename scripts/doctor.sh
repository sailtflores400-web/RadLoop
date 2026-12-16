#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
echo "当前环境概览（不安装软件，不启动服务）"
uname -sm
for cmd in git python3 node npm psql docker nvidia-smi rocminfo; do
  if command -v "$cmd" >/dev/null; then printf '已找到 %s\n' "$cmd"; else printf '未找到 %s\n' "$cmd"; fi
done
if command -v docker >/dev/null; then
  docker compose version || echo "Compose 不可用"
  timeout 8 docker info --format 'Docker Engine {{.ServerVersion}}' 2>/dev/null || echo "Docker Engine 未确认"
fi
df -h .
for path in /dev/dxg /dev/nvidia0 /dev/kfd; do
  if [[ -e "$path" ]]; then echo "发现设备入口 $path，待实测"; fi
done
if command -v python3 >/dev/null; then
  python3 - <<'PY'
import importlib.util, socket
print("当前 Python 环境能找到 sglang 包",bool(importlib.util.find_spec("sglang")))
for port in (5173,8000,5432,30000):
    with socket.socket() as s:
        s.settimeout(.5)
        print("127.0.0.1",port, "可连接" if s.connect_ex(("127.0.0.1",port))==0 else "未连通")
PY
fi
echo "端口或命令存在不能证明服务和模型有效。如需诊断 GPU，请在实际运行推理的环境复查。"
