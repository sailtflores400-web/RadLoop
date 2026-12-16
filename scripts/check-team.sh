#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for script in scripts/*.sh; do bash -n "$script"; done
python3 checks/check_fixtures.py
python3 docs/team/check_examples.py
python3 checks/test_starter.py
python3 research/test_research.py
python3 research/evaluate.py | cmp - research/results.json
echo 'PASS starter checks only. Application, browser, database and SGLang require separate tests.'
