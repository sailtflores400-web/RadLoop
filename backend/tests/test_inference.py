import json
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.db import ROOT, engine
from backend.models.work import Attempt, Job, Result
from backend.worker import claim, commit, step
from inference.provider import Config, infer
from inference.validation import request

from .conftest import get_record, person
from .test_plans import plan, register, version
from .test_records import sign, target


def sample(name):
    return json.loads(
        (ROOT / "inference/examples/inputs" / (name + ".json")).read_text()
    )


CONFIG = Config(provider="fixture")


def record(doc):
    data = person()
    pid = get_record(doc, data)["id"]
    t = target(doc, pid)
    return pid, t


def ledger(doc, t, status="AVAILABLE"):
    return doc.post(
        "/followup-targets/" + t["id"] + "/coverage",
        version(
            t,
            source="虚构登记系统人工核对",
            start="2026-01-01",
            end="2026-12-31",
            status=status,
        ),
    )


def add_report(doc, pid, t):
    r = sign(doc, pid, t["id"], sample("schedule")["documents"][0]["text"], code="R1")
    return doc.get("/reports/" + r["id"])["current"]["id"]


def consult(doc, pid, t, vid, kind="formal"):
    x = sample(kind)["documents"][-1]
    r = sign(
        doc,
        pid,
        t["id"],
        x["text"],
        kind="CONSULT",
        parentVersionId=vid,
        code="M1",
        examDate=x["date"],
        signedAt=x["date"] + "T13:00:00+08:00",
        conclusion="CONFIRMED" if kind == "formal" else "DISCUSSION",
    )
    return doc.get("/reports/" + r["id"])["current"]["id"]


def book(doc, pid, t, code="B1"):
    return doc.post(
        "/appointments/external",
        {
            "patientId": pid,
            "targetId": t["id"],
            "code": code,
            "exam": "胸部 CT",
            "date": "2026-09-10",
            "slot": "10:00",
            "hospital": "虚构检查中心",
        },
    )


def drain(config=CONFIG):
    for _ in range(64):
        if not step(config, "worker-test"):
            return
    raise AssertionError("unexpected queue loop")


def findings(doc, pid):
    return doc.get(
        "/audit-findings", body={"patientId": pid, "status": "PENDING_REVIEW"}
    )["items"]


def calls(pid):
    with Session(engine()) as db:
        return db.scalar(
            select(func.count())
            .select_from(Attempt)
            .join(Job)
            .where(Job.patient_id == pid, Attempt.stage == "INFER")
        )


def test_schedule_to_registration(ai):
    pid, t = record(ai)
    ledger(ai, t)
    vid = add_report(ai, pid, t)
    v2 = consult(ai, pid, t, vid)
    ap = book(ai, pid, t)
    assert (
        ai.get("/appointments", body={"patientId": pid})["items"][0]["roundId"] is None
    )
    assert not ai.get("/rounds", body={"patientId": pid})["total"]
    drain()
    assert calls(pid) == 2
    (f,) = findings(ai, pid)
    assert f["kind"] == "MISSING" and not f["roundId"]
    path = "/audit-findings/" + f["id"]
    detail = ai.get(path)
    assert "9 月" in detail["summary"]
    assert len(detail["evidence"]) == 2
    for e in ai.get(path + "/evidence"):
        d = next(
            r for r in detail["reports"] if r["current"]["id"] == e["documentVersionId"]
        )
        assert d["current"]["content"][e["start"] : e["end"]] == e["quote"]
    wrong = version(
        f,
        plan=plan(pid, t["id"], v2),
        comment="审核后登记",
        publish=True,
        nurseId=ai.get("/auth/me")["id"],
    )
    ai.post(path + "/registration", wrong, status=403)
    assert not ai.get("/rounds", body={"patientId": pid})["total"]
    r = ai.post(path + "/registration", dict(wrong, nurseId=None))
    drain()
    assert not findings(ai, pid)
    assert calls(pid) == 2
    result = ai.get("/rounds/" + r["id"])
    assert result["published"] and result["task"]["appointmentId"] == ap["id"]
    assert result["task"]["status"] == "PENDING_ASSIGNMENT"
    assert ai.get(path)["status"] == "RESOLVED"
    assert len(ai.get("/followup-tasks", body={"patientId": pid})["items"]) == 1


@pytest.mark.parametrize("case", ["discussion", "unknown", "conflict", "existing"])
def test_schedule_controls(ai, case):
    pid, t = record(ai)
    if case != "unknown":
        ledger(ai, t)
    vid = add_report(ai, pid, t)
    v2 = consult(ai, pid, t, vid, "discussion" if case == "discussion" else "formal")
    book(ai, pid, t)
    if case == "conflict":
        book(ai, pid, t, "B2")
    if case == "existing":
        r = ai.post("/followup-plans", {"plan": plan(pid, t["id"], v2)})
        register(ai, ai.get("/rounds/" + r["id"]))
    drain()
    items = findings(ai, pid)
    if case == "existing":
        assert items == []
    elif case == "discussion":
        assert items[0]["kind"] == "MISSING" and "10 月" in items[0]["summary"]
    else:
        assert items[0]["kind"] == "DATA_GAP" and "漏登" not in items[0]["summary"]
        if case == "unknown":
            ledger(ai, t)
            drain()
            assert calls(pid) == 2 and findings(ai, pid)[0]["kind"] == "MISSING"


def test_worker_fencing_and_reconciliation(ai):
    pid, t = record(ai)
    ledger(ai, t)
    add_report(ai, pid, t)
    with ThreadPoolExecutor(2) as pool:
        leases = list(
            pool.map(
                lambda i: claim(CONFIG, f"worker-{i}", lease_seconds=0.35), range(2)
            )
        )
    (lease,) = [item for item in leases if item]
    out = infer(request(json.dumps(lease.payload).encode()), CONFIG)
    import time

    time.sleep(0.4)
    replacement = claim(CONFIG, "replacement")
    assert replacement.job_id == lease.job_id and replacement.token != lease.token
    assert not commit(CONFIG, lease, result=out)
    assert commit(CONFIG, replacement, result=out)
    assert not findings(ai, pid)
    with Session(engine()) as db:
        assert db.scalar(select(Result).where(Result.job_id == lease.job_id))

    def broken(db, j):
        raise RuntimeError("interruption")

    step(CONFIG, "crash", reconciler=broken)
    time.sleep(1.05)
    drain()
    assert calls(pid) == 2 and len(findings(ai, pid)) == 1
    with Session(engine()) as db:
        attempts = list(
            db.scalars(select(Attempt).where(Attempt.job_id == lease.job_id))
        )
        assert {a.error for a in attempts} == {None, "LEASE_EXPIRED", "RECONCILE_ERROR"}
        assert all(a.elapsed_ms is not None and a.wait_ms >= 0 for a in attempts)
