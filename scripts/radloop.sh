#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
export API_PORT=${API_PORT:-18080} WEB_PORT=${WEB_PORT:-15173} PG_LOCAL=${PG_LOCAL:-15434}
export PYTHONPATH="$PWD/scripts/dev:$PWD/tests/integration" PYTHONDONTWRITEBYTECODE=1 LAB_DB=${LAB_DB:-ui_demo}
py="$PWD/.venv/bin/python"
lab(){ "$py" scripts/dev/lab.py "$@"; }
web(){ "$py" scripts/dev/web.py "$@"; }
check(){
 curl -fsS "http://127.0.0.1:$API_PORT/health/ready"
 curl -fsS "http://127.0.0.1:$WEB_PORT/" >/dev/null
 test "$(curl -so /dev/null -w '%{http_code}' "http://127.0.0.1:$WEB_PORT/api/v1/rad/session")" = 401
 echo " API + UI + session check OK"
 "$py" scripts/check_contract.py
}
pm(){
  if command -v pnpm >/dev/null && [[ "$(pnpm --version)" == 8.15.9 ]]; then pnpm "$@"
  else npx --yes pnpm@8.15.9 "$@"; fi
}
build(){ (cd frontend; pm run api:check; pm run build); }
case "${1:-help}" in
 prepare)
  uv sync --locked --all-packages --all-extras --python 3.11
  (cd frontend; pm install --frozen-lockfile)
  if [[ -z ${RAD_PG_BIN:-} ]]; then docker compose version; docker image inspect postgres:16-alpine >/dev/null 2>&1 || docker pull postgres:16-alpine; fi
  bash scripts/check-team.sh
  build;;
 build) build;;
 init) lab init upgrade seed;;
 start|dev)
  test -f ".local/$LAB_DB-actors.json" || { echo "Run init first"; exit 1; }
  lab up start
  if [[ $1 = dev ]]; then web dev; else web preview; fi
  check
  echo "http://127.0.0.1:$WEB_PORT/";;
 check) check;;
 worker) lab worker;;
 stop) web stop; lab halt;;
 integration|browser)
  if ! "$py" -c 'from lab import Lab,free; a=Lab(); free(a.port)' ; then echo "Stop local API before tests"; exit 1; fi
  export LAB_DB=trial_$(date +%s)_$$
  echo "Disposable test database $LAB_DB"
  trap 'web stop; lab halt' EXIT
  lab init upgrade seed start
  if [[ $1 = integration ]]; then
    "$py" -c 'from lab import Lab,R; Lab().python(str(R/"tests/integration/simulation.py"))'
    "$py" tests/integration/business.py
    "$py" tests/integration/jobs.py
  else
    web preview
    check
    "${PW_PYTHON:-$PWD/.local/pw/bin/python}" tests/integration/browser.py
  fi;;
 *) echo "bash scripts/radloop.sh prepare|init|start|dev|check|worker|stop|build|integration|browser"; exit 2;;
esac
