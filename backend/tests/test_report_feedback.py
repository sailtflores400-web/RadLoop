"""The current signed version can progress before it produces a work item."""

import json

from backend.worker import claim, commit, step
from inference.provider import infer
from inference.validation import request

from .test_inference import CONFIG, add_report, calls, consult, drain, findings, record
from .test_read_projections import reads
from .test_records import sign
from .test_target_integrity import correct


def checks(doc):
    return doc.get("/todos", body={"includeReportChecks": "1"})["reportChecks"]


def detail(doc, entry, status=200):
    return doc.get(
        "/reports/" + entry["reportId"], body={"includeReview": "1"}, status=status
    )


def test_signed_report_progress_is_not_a_todo(ai, api, database, admin):
    pid, t = record(ai)
    vid = add_report(ai, pid, t)
    assert "reportChecks" not in ai.get("/todos")
    assert not ai.get("/todos")["total"]
    (entry,) = checks(ai)
    assert entry["state"] == "QUEUED" and entry["versionId"] == vid
    assert entry["pendingCount"] == 0 and entry["jobId"]
    other = api.login("docb", database)
    assert not checks(other)
    for actor in (admin, other):
        detail(actor, entry, status=403)
    queued = detail(ai, entry)
    assert queued["sourceRounds"] == []
    assert queued["scheduleReview"] == {
        "state": "QUEUED",
        "versionId": vid,
        "facts": [],
        "evidence": [],
    }
    admin.get("/todos", body={"includeReportChecks": "1"}, status=403)
    lease = claim(CONFIG, "observe")
    assert checks(ai)[0]["state"] == "ANALYZING"
    result = infer(request(json.dumps(lease.payload).encode()), CONFIG)
    assert commit(CONFIG, lease, result=result)
    assert checks(ai)[0]["state"] == "CHECKING" and not ai.get("/todos")["total"]
    assert detail(ai, entry)["scheduleReview"]["state"] == "CHECKING"
    drain()
    (issue,) = findings(ai, pid)
    (done,) = checks(ai)
    assert done["state"] == "CHECKED" and done["pendingCount"] == 1
    assert done["jobId"] == entry["jobId"] and done["findingId"] == issue["id"]
    with reads() as statements:
        review = detail(ai, done)["scheduleReview"]
    assert all("inference_job.payload" not in q for q in statements)
    assert review["state"] == "CHECKED" and review["versionId"] == vid
    (candidate,) = review["facts"]
    (ref,) = review["evidence"]
    assert candidate["target"] == "右肺上叶结节" and candidate["evidenceIds"] == [
        ref["id"]
    ]
    assert ref["documentVersionId"] == vid and ref["patientId"] == pid
    assert queued["current"]["content"][ref["start"] : ref["end"]] == ref["quote"]
    assert ref["quote"] == candidate["value"]
    assert ai.get("/todos")["total"] == 1 and calls(pid) == 1


def test_consultation_never_overwrites_parent_progress(ai):
    pid, t = record(ai)
    parent = add_report(ai, pid, t)
    drain()
    with reads() as single:
        original = checks(ai)[0]
    child = consult(ai, pid, t, parent)
    with reads() as batch:
        rows = {c["versionId"]: c for c in checks(ai)}
    assert len(batch) == len(single)
    assert all(
        "report_version.content" not in q and "inference_job.payload" not in q
        for q in batch
    )
    assert rows[parent]["jobId"] == original["jobId"] != rows[child]["jobId"]
    assert rows[child]["state"] == "QUEUED"
    drain()
    assert all(c["state"] == "CHECKED" for c in checks(ai)) and calls(pid) == 2
    for vid, action in [(parent, "recommend"), (child, "replace")]:
        review = detail(ai, rows[vid])["scheduleReview"]
        assert review["versionId"] == vid
        assert review["evidence"][0]["documentVersionId"] == vid
        assert review["facts"][0]["action"] == action
    cited = detail(ai, rows[child])["parentSource"]
    assert cited["id"] == parent and cited["reportId"] == original["reportId"]
    assert cited["content"] == detail(ai, original)["current"]["content"]
    assert calls(pid) == 2


def test_empty_failed_and_corrected_reports_stay_distinct(ai):
    pid, t = record(ai)
    first = sign(ai, pid, t["id"], "虚构报告仅记录。", code="E1")
    assert step(
        CONFIG,
        "empty",
        provider=lambda *_: (
            b'{"kind":"schedule","schemaVersion":"1.0","candidates":[]}'
        ),
    )
    drain()
    assert checks(ai)[0]["state"] == "EMPTY"
    sign(ai, pid, t["id"], "不同的虚构报告。", code="E2")
    drain()
    rows = {c["code"]: c for c in checks(ai)}
    assert rows["E2"]["state"] == "FAILED" and rows["E1"]["state"] == "EMPTY"
    for entry in rows.values():
        review = detail(ai, entry)["scheduleReview"]
        assert review["state"] == entry["state"]
        assert not review["facts"] and not review["evidence"]
    assert not ai.get("/todos")["total"]
    d = ai.get("/reports/" + first["id"])
    correct(ai, d, "虚构修订，需重新分析。", [t["id"]])
    (current,) = [c for c in checks(ai) if c["code"] == "E1"]
    assert current["version"] == 2 and current["state"] == "QUEUED"
    assert current["jobId"] != rows["E1"]["jobId"]
    assert current["versionId"] != rows["E1"]["versionId"]


def test_disabled_inference_has_no_phantom_job(doctor):
    pid, t = record(doctor)
    add_report(doctor, pid, t)
    (entry,) = checks(doctor)
    assert entry["state"] == "DISABLED" and entry["jobId"] is None
    assert detail(doctor, entry)["scheduleReview"]["state"] == "DISABLED"
    assert calls(pid) == 0


def test_recent_progress_bounded_independent_of_todo_filter(ai):
    pid, t = record(ai)
    for i in range(6):
        sign(ai, pid, t["id"], f"虚构报告第{i}份。", code=f"F{i}")
    data = ai.get(
        "/todos", body={"includeReportChecks": "1", "keyword": "不匹配", "pageSize": 1}
    )
    assert data["total"] == 0 and not data["items"]
    assert [r["code"] for r in data["reportChecks"]] == ["F5", "F4", "F3", "F2", "F1"]
    assert calls(pid) == 0


def empty_reply(*_):
    return b'{"kind":"schedule","schemaVersion":"1.0","candidates":[]}'


def filtered(doc, result="EMPTY", **q):
    return doc.get("/audit-jobs", body={"reportResult": result, **q})


def test_filtered_reports_survive_page_turn_and_transfer(
    ai, api, database, admin, nurse
):
    from .test_plans import version

    pid, t = record(ai)
    for i in range(6):
        sign(ai, pid, t["id"], f"虚构第{i}份。", code=f"F{i}")
        assert step(CONFIG, "empty", provider=empty_reply)
        drain()
    assert "F0" not in str(checks(ai))
    with reads() as single:
        page = filtered(ai, pageSize=5, page=2)
    assert page["total"] == 6
    (row,) = page["items"]
    report = row["report"]
    assert report["code"] == "F0" and report["version"] == 1
    assert (
        report["candidateCount"] == 0
        and row["diagnostics"]["extraction"] == "not_mentioned"
    )
    assert report["followup"] == {
        "decisions": 0,
        "tasks": 0,
        "drafts": 0,
        "roundId": None,
    }
    with reads() as batch:
        others = filtered(ai, pageSize=5)
    assert len(batch) == len(single)
    assert all(
        "report_version.content" not in q and "inference_job.payload" not in q
        for q in batch
    )
    assert [j["report"]["code"] for j in others["items"]] == [
        f"F{i}" for i in range(5, 0, -1)
    ]
    assert filtered(ai, keyword="f0")["items"] == [row]
    assert filtered(ai, keyword="第0份")["items"] == [row]
    assert "虚构第0份" not in str(row)
    assert not filtered(ai, keyword="第_份")["total"]
    assert not filtered(ai, keyword="%")["total"]
    assert not filtered(ai, "FAILED")["total"]
    assert not ai.get("/todos")["total"]
    assert all("report" not in j for j in ai.get("/audit-jobs")["items"])
    assert "F0" not in str(admin.get("/audit-jobs"))
    for actor in (admin, nurse):
        actor.get("/audit-jobs", body={"reportResult": "EMPTY"}, status=403)
        actor.get(
            "/audit-jobs",
            body={"reportResult": "LOCATED", "keyword": "第0份"},
            status=403,
        )
    ai.get("/audit-jobs", body={"reportResult": "ALL"}, status=422)
    other = api.login("docb", database)
    assert not filtered(other, patientId=pid)["total"]
    assert not filtered(other, keyword="第0份")["total"]
    path = "/patients/" + pid
    ai.post(
        path + "/doctor-transfers",
        version(ai.get(path), newDoctorId=other.get("/auth/me")["id"], reason="交接"),
    )
    assert not filtered(ai, patientId=pid)["total"]
    assert not filtered(ai, keyword="第0份")["total"]
    ai.get("/reports/" + report["reportId"], status=403)
    detail(ai, report, status=403)
    # Transfer schedules a fresh business reconciliation, not another inference.
    assert sum(j["status"] == "QUEUED" for j in other.get("/audit-jobs")["items"]) == 1
    drain()
    assert filtered(other)["total"] == 6 and calls(pid) == 6


def test_empty_plan_context_tracks_only_explicit_versioned_facts(ai):
    from .test_plans import plan, register, version
    from .test_records import target

    pid, t = record(ai)
    second = target(ai, pid, "左肺下叶结节")
    d = sign(ai, pid, t["id"], code="LIMIT", targetIds=[t["id"], second["id"]])
    assert step(CONFIG, "empty", provider=empty_reply)
    drain()

    def current():
        (j,) = filtered(ai)["items"]
        return j["report"]

    link = current()
    original = ai.get("/reports/" + link["reportId"])
    assert link["versionId"] == original["current"]["id"] and current() == link
    b = plan(pid, t["id"], link["versionId"])
    r = ai.post("/followup-plans/drafts", {"plan": b})
    url = "/rounds/" + r["id"]
    (draft,) = detail(ai, link)["sourceRounds"]
    assert draft["currentSource"] and draft["planStatus"] == "PENDING_REVIEW"
    assert not draft["taskStatus"] and draft["targetId"] == t["id"]
    assert current()["followup"] == {
        "decisions": 0,
        "tasks": 0,
        "drafts": 1,
        "roundId": r["id"],
    }
    ai.post(url + "/plan-confirmation", version(r, comment="原文人工复核"))
    drain()
    assert current()["followup"] == {
        "decisions": 1,
        "tasks": 0,
        "drafts": 0,
        "roundId": r["id"],
    }
    register(ai, ai.get(url))
    drain()
    with reads() as single:
        (active,) = detail(ai, link)["sourceRounds"]
    assert active["id"] == r["id"] and active["taskStatus"] == "PENDING_ASSIGNMENT"
    assert current()["followup"] == {
        "decisions": 1,
        "tasks": 1,
        "drafts": 0,
        "roundId": r["id"],
    }
    ai.post("/followup-plans", {"plan": b}, status=409)
    ai.post(
        "/followup-plans",
        {"plan": dict(b, targetId=second["id"], targetLabel="左肺下叶结节")},
    )
    drain()
    with reads() as batch:
        by_target = {r["targetId"]: r for r in detail(ai, link)["sourceRounds"]}
    assert len(batch) == len(single)
    assert by_target[t["id"]] == active
    assert by_target[second["id"]]["taskStatus"] is None
    assert [s["targetId"] for s in ai.get(url)["targetRounds"]] == [t["id"]]
    assert current()["followup"] == {
        "decisions": 2,
        "tasks": 1,
        "drafts": 0,
        "roundId": None,
    }
    correct(ai, ai.get("/reports/" + d["id"]), "虚构更正后的原文。", [t["id"]])
    assert detail(ai, link)["sourceRounds"] == []
    (source,) = ai.get(url)["sources"]
    assert (
        source["id"] == link["versionId"]
        and source["content"] == original["current"]["content"]
    )
    assert source["version"] == 1 and source["currentVersion"] == 2
    assert not filtered(ai)["total"]
    assert step(CONFIG, "empty", provider=empty_reply)
    drain()
    assert current()["version"] == 2 and current()["versionId"] != link["versionId"]
    assert filtered(ai, keyword="更正后的原文")["total"] == 1
    assert current()["followup"] == {
        "decisions": 0,
        "tasks": 0,
        "drafts": 0,
        "roundId": None,
    }
    ai.post("/followup-plans", {"plan": b}, status=409)


def test_filtered_latest_input_before_result_filter_and_distinct_consult(ai):
    from .test_plans import version

    pid, t = record(ai)
    parent = add_report(ai, pid, t)
    assert not filtered(ai)["total"]
    assert step(CONFIG, "empty", provider=empty_reply)
    assert not filtered(ai)["total"]
    drain()
    child = consult(ai, pid, t, parent)
    assert step(CONFIG, "empty", provider=empty_reply)
    drain()
    assert [j["report"]["versionId"] for j in filtered(ai)["items"]] == [child, parent]
    first = filtered(ai)["items"][-1]
    ai.post(
        "/audit-jobs/" + first["id"] + "/rerun",
        version(first, reason="明确要求重新核查"),
    )
    assert filtered(ai)["total"] == 1
    assert not filtered(ai, "LOCATED")["total"]
    drain()
    (located,) = filtered(ai, "LOCATED", keyword="左肺下叶")["items"]
    assert located["report"]["versionId"] == parent
    assert located["report"]["candidateCount"] == 1
    assert located["diagnostics"]["extraction"] == "located"
    assert "左肺下叶" not in str(located)
    assert [j["report"]["versionId"] for j in filtered(ai)["items"]] == [child]
    assert not filtered(ai, keyword="左肺下叶")["total"]
    sign(ai, pid, t["id"], "未命中测试提供方。", code="FAIL")
    drain()
    (failed,) = filtered(ai, "FAILED")["items"]
    assert (
        failed["report"]["code"] == "FAIL" and "extraction" not in failed["diagnostics"]
    )
    assert filtered(ai)["total"] == 1
    d = ai.get("/reports/" + first["report"]["reportId"])
    correct(ai, d, "新原文。", [t["id"]])
    assert not filtered(ai)["total"]
    assert not filtered(ai, "LOCATED")["total"]
    assert next(c for c in checks(ai) if c["versionId"] == child)["state"] == "STALE"
    stale = detail(ai, first["report"])["scheduleReview"]
    assert stale["state"] == "QUEUED" and not stale["facts"]
    child_entry = next(c for c in checks(ai) if c["versionId"] == child)
    stale = detail(ai, child_entry)["scheduleReview"]
    assert stale["state"] == "STALE" and not stale["facts"]
    history = detail(ai, child_entry)["parentSource"]
    assert history["id"] == parent and history["currentVersion"] == 2


def test_plan_recheck_preserves_same_signed_candidates(ai):
    from .test_plans import plan

    pid, t = record(ai)
    vid = add_report(ai, pid, t)
    drain()
    (entry,) = checks(ai)
    before = detail(ai, entry)["scheduleReview"]
    assert before["state"] == "CHECKED" and before["facts"] and before["evidence"]
    ai.post("/followup-plans", {"plan": plan(pid, t["id"], vid)})

    def pending():
        current = detail(ai, entry)
        (linked,) = current["sourceRounds"]
        assert linked["currentSource"] and linked["taskStatus"] is None
        assert current["scheduleReview"] == dict(before, state="CHECKING")

    pending()
    lease = claim(CONFIG, "review")
    assert lease.stage == "RECONCILE"
    pending()
    assert commit(CONFIG, lease)
    assert detail(ai, entry)["scheduleReview"] == before
    assert calls(pid) == 1
