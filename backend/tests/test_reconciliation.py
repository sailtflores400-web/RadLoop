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
