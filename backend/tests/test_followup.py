import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import Decision, ReportVersion

from .conftest import bind_patient
from .test_inference import (
    add_report,
    calls,
    consult,
    drain,
    findings,
    ledger,
    record,
    sample,
)
from .test_manual import completion, deliver, submit, verify
from .test_plans import plan, register, version
from .test_records import target


def scenario(doc, api, nurse, bridge=True, duplicate=False):
    pid, t = record(doc)
    p = doc.get("/patients/" + pid)
    patient = doc.patient(p["name"], p["phone"])
    bind_patient(doc, patient, p, p)
    ledger(doc, t)
    root = add_report(doc, pid, t)
    link = consult(doc, pid, t, root) if bridge else None
    if duplicate:
        target(doc, pid)
    r = doc.post("/followup-plans", {"plan": plan(pid, t["id"], root)})
    url = "/rounds/" + r["id"]
    task = register(doc, doc.get(url))
    turl = "/followup-tasks/" + task["id"]
    t = doc.post(turl + "/assign", version(task, nurseId=nurse.get("/auth/me")["id"]))
    doc.post(url + "/publications", version(doc.get(url)))
    nurse.post(turl + "/accept", version(t))
    texts = sample("addendum")["documents"]
    doc1 = submit(patient, url, texts[0]["text"])
    vid = deliver(nurse, url, turl, doc1)
    drain()
    assert any(f["kind"] == "INSUFFICIENT" for f in findings(doc, pid))
    assert doc.get(url)["task"]["status"] == "PENDING_REVIEW"
    doc.post(
        url + "/supplement-requests",
        version(doc.get(url), reportVersionId=vid, reason="补右侧评价"),
    )
    doc2 = submit(
        patient, url, texts[1]["text"], vid, signed_at="2026-09-13T11:30:00+08:00"
    )
    sid = deliver(nurse, url, turl, doc2)
    drain()
    return pid, patient, url, doc2, sid, link


@pytest.mark.parametrize("dismiss", [False, True])
def test_next_independent(ai, api, dismiss, database):
    nurse = ai.login("nurse", database)
    pid, p, url, doc, sid, bridge = scenario(ai, api, nurse)
    assert calls(pid) == 4
    issues = findings(ai, pid)
    assert not any(i["kind"] == "INSUFFICIENT" for i in issues)
    (f,) = [i for i in issues if i["kind"] == "NEXT_ROUND"]
    detail = ai.get("/audit-findings/" + f["id"])
    rec = detail["recommendation"]
    assert rec["period"]["month"] == "2027-03"
    assert any("左肺下叶" in d["current"]["content"] for d in detail["reports"])
    assert any("右肺上叶结节本次未评价。" == e["quote"] for e in detail["evidence"])
    original = sample("schedule")["documents"][0]["text"].splitlines()[1]
    quote = sample("addendum")["documents"][1]["text"].splitlines()[0]
    bridge_text = sample("formal")["documents"][-1]["text"]
    if dismiss:
        ai.post(
            "/recommendations/" + rec["id"] + "/reviews",
            version(
                rec, decision="DISMISS_NEXT", period=rec["period"], comment="暂不安排"
            ),
        )
        assert ai.get(url)["status"] == "OPEN"
    declined = verify(ai, url, sid, quote, status=409, anchor=original)
    assert "对照时间不同" in declined["message"]
    before = ai.get(url)
    blocked = ai.post(url + "/completion-reviews", completion(before, sid), status=409)
    assert blocked["code"] == "REVIEW_REQUIRED"
    assert ai.get(url)["task"] == before["task"] and not p.get(url)["result"]
    verify(ai, url, sid, quote, bridge=(bridge, bridge_text), anchor=original)
    ai.post(url + "/completion-reviews", completion(ai.get(url), sid))
    assert p.get(url)["result"]
    drain()
    r = ai.get(url)
    assert r["recommendations"][0]["status"] == (
        "DISMISSED" if dismiss else "PENDING_REVIEW"
    )
    if not dismiss:
        ai.post(
            "/recommendations/" + rec["id"] + "/reviews",
            version(
                rec,
                decision="APPROVE_NEXT",
                period=rec["period"],
                comment="人工同意",
                registration={"roundVersion": r["version"]},
            ),
        )
        next_id = ai.get(url)["recommendations"][0]["nextRoundId"]
        assert ai.get("/rounds/" + next_id)["sequence"] == 2
        history = ai.get("/rounds/" + next_id)["targetRounds"]
        assert history == ai.get(url)["targetRounds"]
        assert [row["sequence"] for row in history] == [1, 2]
        assert history[0]["examinedAt"] and history[0]["completedAt"]
        assert all(row["targetId"] == r["targetId"] for row in history)
        assert not history[1]["completedAt"]
        p.get("/rounds/" + next_id, status=403)
    d = ai.get(doc)
    ai.post(
        "/documents/" + d["id"] + "/corrections",
        version(
            d,
            content="右肺上叶结节评价更正，需重新核对。",
            targetIds=[],
            reason="更正本轮结论",
        ),
    )
    assert (
        ai.get(url)["resultUnderReview"]
        and ai.get(url)["task"]["status"] == "COMPLETED"
    )
    assert not p.get(url)["result"]
    original_round = ai.get(url)["targetRounds"][0]
    assert original_round["resultUnderReview"] and not original_round["completedAt"]
    assert any("已结案" in i["summary"] for i in findings(ai, pid))
    with Session(engine()) as db:
        assert db.get(ReportVersion, sid).content.startswith("更正")
        assert db.scalar(
            select(Decision).where(
                Decision.round_id == r["id"], Decision.decision == "CONFIRM_COMPLETE"
            )
        )


def test_same_location_ambiguity(ai, api, nurse):
    _pid, p, url, _doc, sid, bridge = scenario(ai, api, nurse, duplicate=True)
    original = sample("schedule")["documents"][0]["text"].splitlines()[1]
    quote = sample("addendum")["documents"][1]["text"].splitlines()[0]
    response = verify(
        ai,
        url,
        sid,
        quote,
        status=409,
        bridge=(bridge, sample("formal")["documents"][-1]["text"]),
        anchor=original,
    )
    assert "同部位" in response["message"]
    assert not p.get(url)["result"]


def test_correction_while_reviewing(ai, api, nurse):
    _pid, p, url, doc, sid, _bridge = scenario(ai, api, nurse, bridge=False)
    snapshot = ai.get(url)
    d = ai.get(doc)
    ai.post(
        "/documents/" + d["id"] + "/corrections",
        version(d, content="更正当前报告。", targetIds=[], reason="原片核实"),
    )
    ai.post(url + "/completion-reviews", completion(snapshot, sid), status=409)
    assert not p.get(url)["result"]


def test_early_approval_then_one_registration(ai, api, database):
    nurse = ai.login("nurse", database)
    pid, p, url, _doc, sid, bridge = scenario(ai, api, nurse)
    (rec,) = ai.get(url)["recommendations"]
    action = "/recommendations/" + rec["id"] + "/reviews"
    body = version(
        rec, decision="APPROVE_NEXT", period=rec["period"], comment="提前同意，单独办理"
    )
    ai.post(action, body)
    assert ai.get(url)["status"] == "OPEN" and ai.get("/rounds")["total"] == 1
    verify(
        ai,
        url,
        sid,
        sample("addendum")["documents"][-1]["text"].splitlines()[0],
        bridge=(bridge, sample("formal")["documents"][-1]["text"]),
        anchor=sample("schedule")["documents"][0]["text"].splitlines()[1],
    )
    ai.post(url + "/completion-reviews", completion(ai.get(url), sid))
    (approved,) = ai.get(url)["recommendations"]
    assert approved["status"] == "CONFIRMED" and not approved["nextRoundId"]
    body["registration"] = {"roundVersion": ai.get(url)["version"]}
    ai.post(action, dict(body, expectedVersion=approved["version"]))
    ai.post(action, dict(body, expectedVersion=approved["version"]), status=409)
    drain()
    assert [i["kind"] for i in findings(ai, pid)] == []
    assert p.get("/rounds")["total"] == 1
    assert ai.get("/rounds")["total"] == 2 and calls(pid) == 4
    with Session(engine()) as db:
        previous = list(
            db.scalars(select(Decision).where(Decision.round_id == rec["roundId"]))
        )
        assert sum(d.decision == "APPROVE_NEXT" for d in previous) == 1
        (started,) = [d for d in previous if d.decision == "START_NEXT"]
        assert (
            started.snapshot["nextRound"]
            == ai.get(url)["recommendations"][0]["nextRoundId"]
        )
