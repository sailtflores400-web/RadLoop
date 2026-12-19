"""Offline consistency checks on the synthetic acceptance archive, no API or GPU."""

import hashlib
import json
from collections import Counter
from types import SimpleNamespace

from backend.services.assessment import supported
from backend.services.facts import Candidate
from inference.sglang import REVIEW_PROMPT_ID, chat_request
from inference.validation import request, validate

from .phase3_eval import DATA, read, score
from .phase3_perf import REFERENCE, probes


def check(condition, where):
    if not condition:
        raise ValueError(f"记录不一致 · {where}")


def decode(source, raw, digest=None):
    req = request(json.dumps(source).encode())
    if digest:
        wire = chat_request(req.model_dump_json().encode(), REFERENCE, REVIEW_PROMPT_ID)
        check(hashlib.sha256(wire).hexdigest() == digest, digest)
    return validate(req, raw.encode()).model_dump(mode="json")


def verify_reviews(cases, *, live, controlled_pair=False):
    """Project accepted words again. The original HTTP and transaction evidence stays frozen."""
    for name, row in cases.items():
        for material in row["documents"]:
            data = material["input"]
            result = material["validated"]
            raw = material["raw"] if live else json.dumps(result["result"])
            digest = material.get("reconstructedRequestSha256")
            check(bool(digest) == live, material["key"])
            check(decode(data, raw, digest) == result, material["key"])
            source = data["documents"][-1]
            current = material["retest"]
            job = SimpleNamespace(mapping=current["mapping"])
            version = SimpleNamespace(
                id=job.mapping[source["ref"]], content=source["text"]
            )
            target = SimpleNamespace(label=data["target"], identifier="synthetic-id")
            for fact in result["result"]["candidates"]:
                candidate = Candidate(job, None, None, version, fact)
                value = [version.id, fact["assessment"], supported(candidate, target)]
                check(value in current["supported"], (name, value))
        record = row["retest"]
        if controlled_pair:
            check(row["expected"] in ("block", "pass", "complete"), name)
            expected = 409 if row["expected"] == "block" else 200
            check(
                record["review"]["status"] == record["complete"]["status"] == expected,
                name,
            )
            for material in row["documents"]:
                issues = [kind for kind, _ in material["retest"]["issues"]]
                check(("INSUFFICIENT" in issues) == (expected == 409), name)
        before, after = record["before"], record["after"]
        check(before["status"] == "OPEN" and not before["public_result"], name)
        check(before["publication"] == after["publication"], name)
        if record["review"]["status"] == 409:
            check(
                record["complete"]["status"] == 409
                and record["complete"]["code"] == "REVIEW_REQUIRED",
                name,
            )
            check(record["supplement"]["status"] == 200, name)
            check(
                [a[:2] for a in after["audits"][-2:]]
                == [["confirmTarget", "ERROR"], ["complete", "ERROR"]],
                name,
            )
            for field in (
                "status",
                "roundVersion",
                "task",
                "taskVersion",
                "owner",
                "decisions",
                "public_result",
                "db_result",
            ):
                check(before[field] == after[field], (name, field))
        else:
            check(after["task"] == after["status"] == "COMPLETED", name)
            check(
                record["review"]["status"] == record["complete"]["status"] == 200, name
            )
            check(
                after["decisions"][-2:] == ["CONFIRM_TARGET", "CONFIRM_COMPLETE"], name
            )
            check(
                after["public_result"] and after["public_result"] == after["db_result"],
                name,
            )


def verify_generations(runs):
    posts = 0
    for tag, run in runs.items():
        entries = run.get("generations", [])
        check(len(entries) == len(run.get("posts", [])), tag)
        check(all(row["status"] == 200 for row in run.get("posts", [])), tag)
        posts += len(entries)
        for item in entries:
            result = decode(item["request"], item["raw"], item["sha256"])
            if "db" in run:
                attempts = [
                    a
                    for a in run["db"]["job_attempt"]
                    if a["job_id"] == item["job"] and a["id"] == item["attempt"]
                ]
                check(len(attempts) == 1 and attempts[0]["error"] == item["error"], tag)
                matches = [
                    c
                    for c in run["db"].get("candidate_set", [])
                    if c["job_id"] == item["job"]
                ]
                if item["error"] == "STALE_INPUT":
                    check(not item["storedId"] and not matches, tag)
                else:
                    check(
                        len(matches) == 1 and matches[0]["id"] == item["storedId"], tag
                    )
                    check(result == matches[0]["validated"], item["job"])
    return posts


def monitor_totals(run):
    """Reconstruct one isolated configuration from attempts and references."""
    db = run["db"]
    jobs = {j["id"] for j in db["inference_job"]}
    issues = {i["id"] for i in db["review_issue"] if i["job_id"] in jobs}
    attempts = db["job_attempt"]
    check(all(a["job_id"] in jobs for a in attempts), "作业归属")
    infer = [a for a in attempts if a["stage"] == "INFER"]
    local = [a for a in attempts if a["stage"] == "RECONCILE"]
    trace = [a["transport"] for a in infer if a["transport"]]
    saved = sum(bool(a["finished_at"] and not a["error"]) for a in infer)
    check(saved == len(db["candidate_set"]), "保存集合")
    sent = sum(int(t["sent"]) for t in trace)
    check(sent == len(run["posts"]), "生成请求与接收数")
    return {
        "jobs": len(jobs),
        "attempts": len(infer),
        "sent": sent,
        "responses": sum(t.get("status") is not None for t in trace),
        "modelReplies": sum(int(t["model_reply"]) for t in trace),
        "unknown": len(infer) - len(trace),
        "succeeded": saved,
        "failed": sum(bool(a["error"]) for a in infer),
        "reconciliations": len(local),
        "reconcileFailed": sum(bool(a["error"]) for a in local),
        "retries": len(infer) - len({a["job_id"] for a in infer}),
        "issues": len(issues),
        "decisions": sum(
            d["snapshot"].get("finding") in issues for d in db["clinical_decision"]
        ),
    }


def verify_checklist(exported):
    """The historical HTML merges initial and repaired passes in its status field."""
    keys = [row[0] for row in exported["items"]]
    cases = exported["cases"]
    check(len(set(keys)) == len(keys) == 26 and set(keys) == set(cases), "编号")
    outcomes = Counter()
    for key, row in cases.items():
        outcome = row["note"].split("。", 1)[0]
        check(row["status"] == ("通过" if outcome == "修复后通过" else outcome), key)
        outcomes[outcome] += 1
    check(outcomes == {"通过": 13, "修复后通过": 8, "失败": 5}, "历史验收分项")
    failures = {key for key, row in cases.items() if row["status"] == "失败"}
    check(failures == {"A04", "A05", "B01", "B09", "B10"}, "历史失败项")
    return dict(outcomes)


def main():
    docs = DATA.parent
    evidence = json.loads(
        (docs / "phase3-final/evidence.json").read_text(encoding="utf-8")
    )
    exported = json.loads(
        (docs / "phase3-final-results.json").read_text(encoding="utf-8")
    )
    print("历史验收分项", verify_checklist(exported))
    check(exported["run"] == evidence["run"], "轮次")
    answers = read("expected.json")
    inputs = read("inputs.json")
    rows = (DATA / "responses.jsonl").read_text(encoding="utf-8").splitlines()
    results = [
        score(inputs[r["id"]], answers[r["id"]], r) for r in map(json.loads, rows)
    ]
    check(results == evidence["study"]["frozen"], "历史评分")
    print("历史原口径", sum(x["passed"] for x in results), "/", len(results))
    for group in ("control", "evaluation", "fresh", "scope", "syntax", "independent"):
        live = group in ("evaluation", "fresh")
        verify_reviews(evidence[group], live=live, controlled_pair=not live)
        if live:
            traffic = evidence["realPosts"][group]
            documents = sum(len(x["documents"]) for x in evidence[group].values())
            check(
                len(traffic) == documents and all(x["status"] == 200 for x in traffic),
                group,
            )
        print(group, len(evidence[group]), "个场景的引文、候选与决定记录已核对")
    recordings = evidence["performance"]["records"]
    requests = probes()
    check(
        len(recordings) == len(requests)
        and {r["id"] for r in recordings} == set(requests),
        "性能样本",
    )
    for row in recordings:
        if row["http"] == 200:
            validate(requests[row["id"]], row["raw"].encode())
            check(row["usage"]["prompt_tokens"] == row["localPromptTokens"], row["id"])
        else:
            check(
                row["http"] == 400
                and row["localPromptTokens"] > evidence["model"]["context"],
                row["id"],
            )
    count = verify_generations(evidence["runs"])
    print("Worker 观测中可重建的生成请求", count)
    single = evidence["runs"]["b01-live2"]
    counters = [
        json.loads(row[row.index("{") :])
        for row in single["browser"]
        if row.startswith("监控 ")
    ]
    check(not any(counters[0].values()), "监控初始窗口")
    check(counters[-1] == monitor_totals(single), "终点监控与数据库")
    check(all(m["sent"] == 1 for m in counters[1:]), "台账变化应复用提取")
    for tag in ("checklist-final", "normal-verified"):
        print(tag, monitor_totals(evidence["runs"][tag]))
    print(
        "清单兼容状态", dict(Counter(x["status"] for x in exported["cases"].values()))
    )
    print("仅离线核对。未启动服务、重新生成模型输出或重做医疗判断。")


if __name__ == "__main__":
    main()
