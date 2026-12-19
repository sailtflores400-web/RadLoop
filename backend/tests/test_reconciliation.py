"""T2 — new business facts reuse candidates. Keep medical and execution decisions distinct."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import Decision

from .test_inference import (
    add_report,
    book,
    calls,
    consult,
    drain,
    findings,
    ledger,
    record,
    sample,
)
from .test_plans import plan, register, version
from .test_records import sign


def test_old_task_does_not_hide_new_problem(ai):
    pid, t = record(ai)
    ledger(ai, t)
    v = add_report(ai, pid, t)
    prev = ai.post("/followup-plans", {"plan": plan(pid, t["id"], v)})
    url = "/rounds/" + prev["id"]
    register(ai, ai.get(url))
    ai.post(
        url + "/cancellation",
        version(
            ai.get(url),
            reason="已停止旧安排",
            feedback="无",
            booking="无",
            handover="无",
            materials="无",
        ),
    )
    drain()
    assert not findings(ai, pid)
    d = sign(
        ai, pid, t["id"], sample("schedule")["documents"][0]["text"], code="R1-new"
    )
    vid = ai.get("/reports/" + d["id"])["current"]["id"]
    consult(ai, pid, t, vid)
    b = book(ai, pid, t)
    drain()
    (f,) = findings(ai, pid)
    assert f["kind"] == "MISSING" and v not in f["versionIds"]
    assert "9 月" in f["summary"] and calls(pid) == 3
    assert ai.get(url)["task"]["status"] == "CANCELLED"
    assert ai.get("/appointments")["items"][0]["id"] == b["id"]


def test_human_corrected_period_and_decision_count(ai):
    pid, t = record(ai)
    ledger(ai, t)
    source = add_report(ai, pid, t)
    drain()
    (f,) = findings(ai, pid)
    body = version(
        f,
        plan=plan(pid, t["id"], source),
        comment="经医生复核改为九月",
        publish=True,
        nurseId=None,
    )
    r = ai.post("/audit-findings/" + f["id"] + "/registration", body)
    drain()
    with Session(engine()) as db:
        decisions = list(
            db.scalars(select(Decision).where(Decision.round_id == r["id"]))
        )
        assert len(decisions) == 2 and {d.decision for d in decisions} == {
            "REGISTER",
            "CONFIRM_PLAN",
        }
        decision = next(d for d in decisions if d.decision == "CONFIRM_PLAN")
        assert decision.snapshot["candidate"]["proposed"]["month"] == "2026-10"
        assert decision.snapshot["corrected"]["period"]["month"] == "2026-09"
    assert not findings(ai, pid) and calls(pid) == 1


def test_unlinked_report_manual_resolution(ai):
    pid, t = record(ai)
    d = sign(ai, pid, None, sample("schedule")["documents"][0]["text"], code="unlinked")
    vid = ai.get("/reports/" + d["id"])["current"]["id"]
    drain()
    (f,) = findings(ai, pid)
    assert f["kind"] == "DATA_GAP" and not f["targetId"]
    manual = plan(pid, t["id"], vid)
    manual["period"]["month"] = "2026-10"
    r = ai.post(
        "/audit-findings/" + f["id"] + "/registration",
        version(
            f, plan=manual, nurseId=None, publish=False, comment="人工核对病灶标识"
        ),
    )
    drain()
    assert not findings(ai, pid)
    assert ai.get("/rounds/" + r["id"])["task"]
    assert calls(pid) == 1


def test_stale_coverage_blocks_old_missing_command(ai):
    pid, t = record(ai)
    ledger(ai, t)
    source = add_report(ai, pid, t)
    drain()
    (f,) = findings(ai, pid)
    latest = ai.get("/followup-targets")["items"][0]
    ledger(ai, latest, "UNAVAILABLE")
    ai.post(
        "/audit-findings/" + f["id"] + "/registration",
        version(
            f,
            plan=plan(pid, t["id"], source),
            nurseId=None,
            publish=True,
            comment="基于已失效台账",
        ),
        status=409,
    )
    assert not ai.get("/rounds")["total"]
    drain()
    (new,) = findings(ai, pid)
    assert new["kind"] == "DATA_GAP" and calls(pid) == 1


def test_formal_change_only_supersedes_referenced_report(ai):
    pid, t = record(ai)
    ledger(ai, t)
    vid = add_report(ai, pid, t)
    consult(ai, pid, t, vid)
    sign(
        ai, pid, t["id"], sample("schedule")["documents"][0]["text"], code="independent"
    )
    drain()
    (f,) = findings(ai, pid)
    assert (
        f["kind"] == "DATA_GAP" and "冲突" in f["summary"] and len(f["versionIds"]) == 3
    )


def test_plan_confirmation_keeps_review_note_separate_from_public_instructions(ai):
    pid, t = record(ai)
    ledger(ai, t)
    source = add_report(ai, pid, t)
    drain()
    (issue,) = findings(ai, pid)
    submitted = plan(pid, t["id"], source)
    submitted["requirements"] = "请携带既往片。"
    reason = "院内核实记录，按主管复核调整。"
    r = ai.post(
        "/followup-plans",
        version(issue, findingId=issue["id"], plan=submitted, comment=reason),
    )
    view = ai.get("/rounds/" + r["id"])
    assert view["plan"]["requirements"] == submitted["requirements"]
    assert not view["published"] and not view["task"]
    with Session(engine()) as db:
        choice = db.scalars(select(Decision).filter_by(round_id=r["id"])).one()
        assert choice.comment == reason
        assert choice.snapshot["corrected"]["requirements"] == submitted["requirements"]


def test_concurrent_acceptance_and_retry_do_not_duplicate_publication(ai, database):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from backend.models.clinical import Plan, Publication, Round
    from backend.models.execution import Task
    from backend.models.identity import Audit

    pid, t = record(ai)
    ledger(ai, t)
    source = add_report(ai, pid, t)
    drain()
    (issue,) = findings(ai, pid)
    route = "/audit-findings/" + issue["id"] + "/registration"
    payload = version(
        issue,
        plan=plan(pid, t["id"], source),
        comment="主管复核九月安排",
        publish=True,
        nurseId=None,
    )
    start = Barrier(2)
    other = ai.login("doc", database)

    def accept(pair):
        client, key = pair
        start.wait(timeout=10)
        return client.api.post(
            "/api/v1" + route,
            json=payload,
            headers={"Authorization": "Bearer " + client.token, "Idempotency-Key": key},
        )

    requests = [(ai, "acceptance-first"), (other, "acceptance-second")]
    with ThreadPoolExecutor(2) as pool:
        replies = list(pool.map(accept, requests))
    assert sorted(r.status_code for r in replies) == [200, 409]
    success = next(i for i, r in enumerate(replies) if r.status_code == 200)
    conflict = replies[1 - success].json()
    assert (
        conflict["code"] == "STATE_CONFLICT" and "核查事项已变化" in conflict["message"]
    )
    winner, key = requests[success]
    # The winning caller didn't receive its reply and retries with its original key.
    replay = winner.post(route, payload, key=key)
    assert replay == replies[success].json()["data"]
    different = winner.post(
        route, dict(payload, comment="另一意见"), key=key, status=409
    )
    assert different["code"] == "IDEMPOTENCY_CONFLICT"
    drain()
    assert not findings(ai, pid)
    with Session(engine()) as db:
        for model in (Round, Plan, Task, Publication):
            assert len(db.scalars(select(model)).all()) == 1
        assert sorted(db.scalars(select(Decision.decision))) == [
            "CONFIRM_PLAN",
            "REGISTER",
        ]
        audits = db.scalars(select(Audit).filter_by(action="confirmAndRegister")).all()
        assert len([a for a in audits if a.category != "ERROR"]) == 1
        assert {a.request_id for a in audits if a.category == "ERROR"} == {
            conflict["requestId"],
            different["requestId"],
        }
