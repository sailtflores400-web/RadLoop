#!/bin/sh
# Use the same checks from a working tree, a source package or GitHub Actions.
set -eu
cd "$(dirname "$0")/.."
unset RADLOOP_INFERENCE_CONFIG RADLOOP_DATABASE_URL RADLOOP_ISOLATED RADLOOP_TEST_RAISE PGPASSWORD

python_checks() {
    python -m ruff check backend scripts inference
    python -m ruff format --check backend scripts inference
}

backend_checks() {
    python_checks
    python -B -m scripts.verify_acceptance
    # conftest owns a disposable PostgreSQL container and a database per test.
    python -B -m pytest -q --tb=short backend/tests inference/tests --api-coverage
}

frontend_checks() (
    cd frontend
    npm run check
    npm test
    npm run test:contract
    npm run build
    npm run test:production
)

browser_checks() {
    (cd frontend && npm run e2e)
    python -B -m scripts.demo --browser --no-worker
    python -B -m scripts.demo --browser --config inference/examples/fixture.toml
    python -B -m scripts.demo --browser --unavailable
}

case "${1:-quick}" in
    quick)
        python_checks
        sh inference/check.sh
        (cd frontend && npm run check && npm run typecheck && npm test)
        ;;
    backend) backend_checks ;;
    frontend) frontend_checks ;;
    full)
        backend_checks
        frontend_checks
        ;;
    browser) browser_checks ;;
    *)
        echo 'Usage: sh scripts/check.sh [quick|backend|frontend|full|browser]' >&2
        exit 2
        ;;
esac
