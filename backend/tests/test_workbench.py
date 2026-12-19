"""T2–T3. Distinguish raw model descriptions, verified business coverage, and technical failure."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.work import Attempt, Job

from .test_inference import (
    add_report,
    book,
    calls,
    consult,
    drain,
    findings,
    ledger,
    record,
)
from .test_records import sign


def test_candidate_evidence_and_historical_coverage(ai):
    pid, t = record(ai)
    ledger(ai, t)
    initial = add_report(ai, pid, t)
    new = consult(ai, pid, t, initial)
    ap = book(ai, pid, t)
    drain()
    (f,) = findings(ai, pid)
    path = "/audit-findings/" + f["id"]
    detail = ai.get(path)
    coverage = detail["ledgerInfo"]
    assert coverage["verifiedBy"] == ai.get("/auth/me")["id"] and coverage["verifiedAt"]
    assert (
        coverage["start"] == "2026-01-01"
        and coverage["source"] == "虚构登记系统人工核对"
    )
    assert detail["appointments"][0]["id"] == ap["id"]
    data = {item["versionId"]: item["facts"][0] for item in detail["extractions"]}
    assert data[new]["action"] == "replace" and data[new]["precision"] == "month"
    assert (
        data[initial]["action"] == "recommend"
        and data[initial]["timingRaw"] == "2026 年 10 月"
    )
    assert [(c["sourceVersionId"], c["confirmed"]) for c in detail["changes"]] == [
        (new, True)
    ]
    count = calls(pid)
    ledger(ai, ai.get("/followup-targets")["items"][0], "UNAVAILABLE")
    drain()
    assert calls(pid) == count
    assert ai.get(path)["ledgerInfo"] == coverage
    with Session(engine()) as db:
        reconciliations = list(
            db.scalars(select(Attempt).where(Attempt.stage == "RECONCILE"))
        )
        assert len(reconciliations) == 3


def test_failed_consult_does_not_justify_old_omission(ai):
    pid, t = record(ai)
    ledger(ai, t)
    initial = add_report(ai, pid, t)
    drain()
    (f,) = findings(ai, pid)
    assert f["kind"] == "MISSING"
    sign(
        ai,
        pid,
        t["id"],
        "决定调整随访，具体时间待核对。",
        kind="CONSULT",
        parentVersionId=initial,
        code="M2",
        examDate="2026-04-01",
        signedAt="2026-04-01T11:00:00+08:00",
        conclusion="CONFIRMED",
    )
    drain()
    summary = ai.get("/audit-overview")
    assert summary["failures"] == 1 and summary["gaps"] == 1
    (issue,) = findings(ai, pid)
    assert issue["kind"] == "DATA_GAP"
    assert "会诊" in issue["summary"] and len(issue["versionIds"]) == 2
    assert ai.get("/audit-findings/" + f["id"])["status"] == "STALE"
    assert calls(pid) == 2
    with Session(engine()) as db:
        failed = db.scalar(select(Job).where(Job.status == "FAILED"))
        assert failed.last_error == "NO_TEST_FIXTURE"


def test_bulk_scan_returns_all_jobs_and_no_future_parent(ai):
    pid, t = record(ai)
    d = sign(
        ai,
        pid,
        t["id"],
        "早期检查，较晚签发。",
        code="R-late",
        signedAt="2026-07-01T11:00:00+08:00",
    )
    vid = ai.get("/reports/" + d["id"])["current"]["id"]
    body = {
        "patientId": pid,
        "code": "M-old",
        "exam": "胸部 CT",
        "hospital": "虚构院",
        "kind": "CONSULT",
        "examDate": "2026-04-01",
        "signedAt": "2026-04-01T11:00:00+08:00",
        "content": "会诊讨论。",
        "targetIds": [t["id"]],
        "parentVersionId": vid,
        "conclusion": "DISCUSSION",
    }
    ai.post("/documents", body, status=422)
    add_report(ai, pid, t)
    jobs = ai.post("/audit-jobs", {"scope": "PATIENT", "patientId": pid})
    assert len(set(jobs["jobIds"])) == 2 and jobs["jobId"] in jobs["jobIds"]
    drain()
    assert calls(pid) == 2
    assert ai.get("/audit-jobs")["total"] == 2


def test_doctor_review_reads_originals_in_bulk(ai):
    from sqlalchemy import event

    from .test_plans import version

    def review(include_consult):
        pid, target = record(ai)
        ledger(ai, target)
        first = add_report(ai, pid, target)
        if include_consult:
            consult(ai, pid, target, first)
        drain()
        (item,) = findings(ai, pid)
        assert len(item["versionIds"]) == (2 if include_consult else 1)
        reads = []

        def capture(conn, cursor, sql, params, context, many):
            if sql.startswith("SELECT") and "FROM report_version" in sql:
                reads.append(True)

        event.listen(engine(), "before_cursor_execute", capture)
        try:
            ai.post(
                "/audit-findings/" + item["id"] + "/dismiss",
                version(item, reason="人工核实后不采纳"),
            )
        finally:
            event.remove(engine(), "before_cursor_execute", capture)
        return len(reads)

    assert review(True) == review(False)
