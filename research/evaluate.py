"""Public synthetic development contrasts. Run from any working directory."""
import argparse
import json
import re
from collections import defaultdict, Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
YES, NO, REVIEW, ERROR = "support", "insufficient", "review", "error"


def unique(items):
    out = {}
    for key, value in items:
        if key in out:
            raise ValueError("duplicate key " + key)
        out[key] = value
    return out


def load(path):
    return json.loads(Path(path).read_text(encoding="utf-8"), object_pairs_hook=unique)


def dataset():
    rows, gold = load(HERE / "cases.json"), load(HERE / "gold.json")
    inputs = unique([(r["id"], r) for r in rows])
    if not inputs or inputs.keys() != gold.keys():
        raise ValueError("id mismatch")
    pairs = defaultdict(list)
    for key, g in gold.items():
        pairs[g["pair"]].append(key)
    for ids in pairs.values():
        if (len(ids) != 2 or {gold[i]["label"] for i in ids} != {YES, NO}
                or len({inputs[i]["target"] for i in ids}) != 1
                or len({inputs[i]["report"] for i in ids}) != 2):
            raise ValueError("invalid contrast")
    return inputs, gold, pairs


def baseline(row, method):
    target, report = row["target"], row["report"]
    if method == "exam_match":
        # By construction all reports match the scheduled exam and period.
        return YES
    if method == "mention":
        return YES if target in report else NO
    if method != "clause":
        raise ValueError("method")
    for clause in re.split(r"[，。；！？\n]", report):
        if (target in clause and re.search("已评价|已对照|较前未见变化|稳定|已消失", clause)
                and not re.search("未评价|无法评价|未予对照|未对照|拟评价|建议", clause)):
            return YES
    return NO


def validate(rows, answers):
    if not isinstance(answers, dict) or answers.keys() - rows.keys():
        raise ValueError("unknown id or format")
    out, invalid = {}, []
    for i, row in rows.items():
        if i not in answers:
            out[i] = ERROR
            continue
        item = answers[i]
        if not isinstance(item, dict) or set(item) != {"decision", "quote"}:
            raise ValueError("bad fields " + i)
        d, q = item["decision"], item["quote"]
        if d not in (YES, NO, REVIEW, ERROR) or not isinstance(q, str):
            raise ValueError("bad decision or quote " + i)
        if (d == YES and not q.strip()) or (q and q not in row["report"]):
            d = ERROR
            invalid.append(i)
        out[i] = d
    return out, invalid


def ratio(a, b):
    return round(a / b, 6) if b else None


def score(gold, pairs, out):
    if out.keys() != gold.keys():
        raise ValueError("missing decision")
    counts = Counter((g["label"], out[i]) for i, g in gold.items())
    tp, fp = counts[YES, YES], counts[NO, YES]
    n, pos = len(gold), sum(g["label"] == YES for g in gold.values())
    failed = [k for k, ids in pairs.items() if any(out[i] != gold[i]["label"] for i in ids)]
    return dict(n=n, positives=pos, negatives=n-pos, tp=tp, fp=fp,
                correct=tp+counts[NO, NO], pairs=len(pairs), both_correct=len(pairs)-len(failed),
                failed_pairs=failed, false_prompt_rate=ratio(fp, n-pos),
                false_share_of_prompts=ratio(fp, tp+fp), sensitivity=ratio(tp, pos),
                coverage=ratio(sum(v in (YES, NO) for v in out.values()), n),
                review=sum(v == REVIEW for v in out.values()), error=sum(v == ERROR for v in out.values()),
                decisions=out)


def run(path=None):
    rows, gold, pairs = dataset()
    results = {}
    for method in ("exam_match", "mention", "clause"):
        results[method] = score(gold, pairs, {i: baseline(r, method) for i, r in rows.items()})
    if path:
        answers = load(path)
        out, invalid = validate(rows, answers)
        raw = {i: answers[i]["decision"] if i in answers else ERROR for i in rows}
        results["external_before_quote_check"] = score(gold, pairs, raw)
        results["external"] = dict(score(gold, pairs, out), invalid_quote_ids=invalid)
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--predictions", type=Path)
    args = parser.parse_args()
    print(json.dumps(run(args.predictions), ensure_ascii=False, indent=2))
