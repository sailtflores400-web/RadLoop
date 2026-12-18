import argparse
import json
import sys
import time
from pathlib import Path

from .contract import CONTRACT_VERSION, Validated, request_type, response_type
from .provider import Config, infer
from .validation import Failure, request


def schemas():
    for name, t in [
        ("input", request_type),
        ("output", response_type),
        ("validated", Validated),
    ]:
        schema = t.json_schema() if hasattr(t, "json_schema") else t.model_json_schema()
        schema["$schema"] = "https://json-schema.org/draft/2020-12/schema"
        yield (
            f"{name}-{CONTRACT_VERSION}.json",
            json.dumps(schema, ensure_ascii=False, indent=2) + "\n",
        )


def run(data, config):
    req = request(data)
    for n in range(config.retries + 1):
        try:
            return infer(req, config).model_dump(mode="json")
        except Failure as e:
            if not e.retryable or n == config.retries:
                raise
            time.sleep(0.05 * 2**n)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["one", "batch", "schema"])
    parser.add_argument("file", nargs="?")
    parser.add_argument("--config")
    args = parser.parse_args()
    if args.mode == "schema":
        for name, data in schemas():
            (Path(__file__).parent / "schemas" / name).write_text(
                data, encoding="utf-8"
            )
        return 0
    try:
        data = Path(args.file).read_bytes() if args.file else sys.stdin.buffer.read()
        config = Config.read(args.config)
    except (OSError, Failure) as e:
        print(json.dumps({"error": getattr(e, "code", "INPUT_IO")}))
        return 2
    bad = False
    rows = data.splitlines() if args.mode == "batch" else [data]
    for line, raw in enumerate(rows or [b""], 1):
        try:
            out = {"line": line, "ok": True, **run(raw, config)}
        except Failure as e:
            bad = True
            out = {"line": line, "ok": False, "error": e.code, "retryable": e.retryable}
        print(json.dumps(out, ensure_ascii=False))
    return int(bad)


if __name__ == "__main__":
    sys.exit(main())
