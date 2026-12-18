#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
python_bin=$(command -v python)
exec env -i PATH="$PATH" PYTHONNOUSERSITE=1 PYTHONDONTWRITEBYTECODE=1 "$python_bin" -m unittest discover -s inference/tests -v
