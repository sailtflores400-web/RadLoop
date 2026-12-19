"""Replay the frozen synthetic cases or run each once against local SGLang."""

import argparse
import json
import time
from collections import Counter
from pathlib import Path

from inference.provider import Config, http_adapter, infer
from inference.sglang import REVIEW_PROMPT_ID, Transport
from inference.validation import Failure, parse, request, validate

DATA = Path(__file__).resolve().parents[1] / "docs" / "phase3-evaluation"
GROUPS = ("candidates", "recommendations", "withdrawals")


def read(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def generate(inputs, config, destination):
    # Restricted to the repository's fictitious reports. The rubric, patient
    # records, prior decisions and evaluation code never enter the model input.
    if (
        config.provider != "http"
        or config.protocol != "sglang"
        or config.prompt != REVIEW_PROMPT_ID
    ):
        raise ValueError("需要本机 SGLang 和 " + REVIEW_PROMPT_ID)
    with destination.open("x", encoding="utf-8") as fp:
        for key, data in inputs.items():
            req = request(json.dumps(data).encode())
            observation = Transport()
            row = {"id": key, "model": config.model, "prompt": config.prompt}

            def capture(payload, cfg, *, observation=observation, row=row):
                raw = http_adapter(payload, cfg, observation=observation)
                row["raw"] = raw.decode("utf-8", errors="replace")
                return raw

            started = time.monotonic()
            try:
                infer(req, config, provider=capture)
            except Failure as exc:
                row["error"] = exc.code
            row.update(
                seconds=round(time.monotonic() - started, 3), http=observation.status
            )
            print(json.dumps(row, ensure_ascii=False), file=fp, flush=True)


def compare(fact, truth, documents):
    current = documents[-1]
    evidence = [
        q["quote"]
        for q in fact["evidence"]
        if q["ref"] == current["ref"]
        and q["version"] == current["version"]
        and q["quote"] in current["text"]
    ]
    checks = {"target": fact["target"] == truth["target"]}
    for name in ("action", "assessment"):
        if truth.get(name):
            checks[name] = fact[name] == truth[name]
    if "exam" in truth:
        checks["exam"] = "".join(fact["exam"].split()) == "".join(truth["exam"].split())
    if truth.get("old"):
        prior, parent = fact["replaces"], documents[-2]
        checks["parent"] = (prior["ref"], prior["version"], prior["quote"]) == (
            parent["ref"],
            parent["version"],
            truth["old"],
        )
    proof = list(truth["proof"])
    if "timing" in truth:
        actual, expected = fact["timing"], truth["timing"]
        precision = expected["precision"]
        allowed = precision if isinstance(precision, list) else [precision]
        checks["time"] = actual["precision"] in allowed and all(
            actual[field] == expected[field] for field in ("raw", "value")
        )
        proof.append(expected["raw"])
        condition = truth["condition"]
        checks["condition"] = (
            any(condition in q for q in fact["qualifiers"])
            if condition
            else not fact["qualifiers"]
        )
        # The human reviewer also inspects scope and quote meaning in the report.
        checks["scope"] = bool(fact["scope"].strip())
    checks["support"] = all(any(part in text for text in evidence) for part in proof)
    return checks


def score(data, rubric, row):
    req = request(json.dumps(data).encode())
    raw = row.get("raw", "").encode()
    output = {}
    error = row.get("error")
    try:
        parsed = parse(raw, response_to=req.schemaVersion)
        if parsed.kind != req.kind:
            raise Failure("KIND_MISMATCH")
        output = parsed.model_dump(mode="json")
        validate(req, raw)
    except Failure as exc:
        error = error or exc.code

    missed, extra, checks, faults = 0, 0, [], []
    for group in GROUPS:
        candidates = list(output.get(group, []))
        for expected in rubric[group]:
            options = [f for f in candidates if f["target"] == expected["target"]]
            if not options:
                missed += 1
                faults.append(group + ".missing")
                # A missed fact contributes to each applicable denominator.
                fields = ["target", "support"]
                fields.extend(
                    k for k in ("exam", "assessment", "action") if expected.get(k)
                )
                if expected.get("old"):
                    fields.append("parent")
                if expected.get("timing"):
                    fields.extend(("time", "scope", "condition"))
                checks.append(dict.fromkeys(fields, False))
                continue
            fact = next(
                (
                    f
                    for f in options
                    if f.get("timing", {}).get("raw")
                    == expected.get("timing", {}).get("raw")
                ),
                options[0],
            )
            candidates.remove(fact)
            fields = compare(fact, expected, data["documents"])
            checks.append(fields)
            faults.extend(group + "." + k for k, v in fields.items() if not v)
        extra += len(candidates)
        if candidates:
            faults.append(group + ".extra")
    actual_positive = any(
        f.get("assessment") == "evaluated" for f in output.get("candidates", [])
    )
    expected_positive = any(
        f.get("assessment") == "evaluated" for f in rubric["candidates"]
    )
    semantic = bool(output) and not faults
    return {
        "id": row["id"],
        "structure": bool(output),
        "error": error,
        "semantic": semantic,
        "passed": semantic and not error,
        "extra": extra,
        "missed": missed,
        "checks": checks,
        "faults": faults,
        "unsafe": actual_positive and not expected_positive,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--config", help="运行冻结样本所用的本机配置。默认仅重放已保存的输出。"
    )
    parser.add_argument(
        "--output", type=Path, help="新建本次推理的响应文件，已有文件不会被覆盖。"
    )
    parser.add_argument("--replay", type=Path, help="指定离线重放的 JSONL 文件。")
    args = parser.parse_args()
    if bool(args.config) != bool(args.output) or (args.config and args.replay):
        parser.error("实测需同时指定 --config 和 --output，与 --replay 互斥")
    inputs = read("inputs.json")
    if args.config:
        generate(inputs, Config.read(args.config), args.output)
    path = args.output or args.replay or DATA / "responses.jsonl"
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
    if [r["id"] for r in rows] != list(inputs):
        parser.error("样本顺序或数量与冻结清单不符")
    expected = read("expected.json")
    counts = Counter()
    for row in rows:
        key = row["id"]
        result = score(inputs[key], expected[key], row)
        print(json.dumps(result, ensure_ascii=False))
        counts.update(
            {
                "total": 1,
                "passed": result["passed"],
                "blocked": bool(result["error"]),
                "unsafe": result["unsafe"],
                "missed": result["missed"],
                "extra": result["extra"],
            }
        )
    print(json.dumps(counts, ensure_ascii=False))


if __name__ == "__main__":
    main()
