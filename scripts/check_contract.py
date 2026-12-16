"""Compare a running local Fastro API to the versioned RadLoop HTTP contract."""

import json
import os
import urllib.request
from pathlib import Path

root = Path(__file__).resolve().parents[1]
port = int(os.getenv("API_PORT", "18080"))
expected = json.loads((root / "docs/team/openapi-v3.9.json").read_text())
with urllib.request.urlopen(f"http://127.0.0.1:{port}/openapi.json", timeout=10) as res:
    actual = json.load(res)


def contract(schema):
    paths = {key: value for key, value in schema["paths"].items() if key.startswith("/api/v1/rad/")}
    return paths, schema["components"]["schemas"]


if contract(expected) != contract(actual):
    raise SystemExit("API differs from the snapshot. Review the API change and regenerate types.")
print("Live OpenAPI matches snapshot:", len(contract(actual)[0]), "RadLoop paths")
