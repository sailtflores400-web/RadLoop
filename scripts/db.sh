#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
config=.local/db.env
case "${1:-}" in
  init|host-check) exec python3 scripts/dbconfig.py "$1" ;;
  up|check|stop|backup|validate) ;;
  *) echo '用法：bash scripts/db.sh init|validate|up|check|host-check|backup|stop' >&2; exit 2 ;;
esac
[[ -f "$config" ]] || { echo '未找到配置，请先 init' >&2; exit 1; }
python3 scripts/dbconfig.py validate
command -v docker >/dev/null || { echo '未找到 Docker' >&2; exit 1; }
unset RADLOOP_OWNER_PASSWORD RADLOOP_APP_PASSWORD RADLOOP_DB_PORT
project="radloop_$(printf '%s' "$PWD" | cksum | cut -d' ' -f1)"
dc=(docker compose -p "$project" --env-file "$config" -f deploy/postgres.yaml)
case "$1" in
  validate) "${dc[@]}" config --quiet ;;
  up) "${dc[@]}" up -d --wait postgres ;;
  check)
    "${dc[@]}" exec -T postgres sh -ec 'export PGPASSWORD="$RADLOOP_APP_PASSWORD"; exec psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U radloop_app -d radloop -Atc "SELECT current_database(),current_user,1"' | grep -Fx 'radloop|radloop_app|1'
    echo '容器内应用账号查询成功，宿主机连接与业务表迁移需另测' ;;
  backup)
    mkdir -p backups
    file=$(mktemp backups/radloop.XXXXXXXX)
    trap 'rm -f -- "$file"' EXIT
    "${dc[@]}" exec -T postgres pg_dump -U radloop_owner -d radloop -Fc >"$file"
    "${dc[@]}" exec -T postgres pg_restore --list <"$file" >/dev/null
    mv "$file" "$file.dump"
    echo "备份目录可读，尚未验证恢复 $file.dump" ;;
  stop) "${dc[@]}" stop postgres ;;
esac
