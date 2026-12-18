"""Protect pending and signed next-round actions against late model and document changes."""

import json
from copy import deepcopy

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import ROOT, engine
from backend.models.clinical import Decision
from backend.models.work import Result
from backend.worker import step

from .test_followup import scenario
from .test_inference import CONFIG, drain, findings
from .test_manual import deliver, submit
from .test_plans import setup, version
from .test_target_integrity import correct


def pending(ai, api, database):
    pid, _, url, doc, sid, link = scenario(ai, api, ai.login("nurse", database))
    (issue,) = [f for f in findings(ai, pid) if f["kind"] == "NEXT_ROUND"]
    (rec,) = ai.get(url)["recommendations"]
    assert rec["sourceVersionId"] == sid and rec["id"] == issue["recommendationId"]
    return pid, url, doc, link, issue, rec


def decide(doc, rec, status=200):
    return doc.post(
        "/recommendations/" + rec["id"] + "/reviews",
        version(
            rec,
            decision="APPROVE_NEXT",
            period=rec["period"],
            comment="复核原句后提前批准",
        ),
        status=status,
    )


def rerun(ai, job_id):
    path = "/audit-jobs/" + job_id
    job = ai.get(path)
    return ai.post(path + "/rerun", version(job, reason="授权重新核实"))


def test_rerun_conflict_fences_then_restores_with_history(ai, api, database):
    pid, url, _doc, _link, issue, rec = pending(ai, api, database)
    another = rerun(ai, issue["jobId"])
    response = json.loads(
        (ROOT / "inference/examples/responses/addendum.json").read_bytes()
    )
    other = deepcopy(response["candidates"][0])
    other["next"]["timing"]["value"] = "2027-09"
    response["candidates"].append(other)
    assert step(CONFIG, "second", provider=lambda *_: json.dumps(response).encode())
    # Saving the newer set closes the stale decision window even before reconciliation.
    decide(ai, rec, 409)
    drain()
    assert {f["kind"] for f in findings(ai, pid)} == {"DATA_GAP"}
    (stale,) = ai.get(url)["recommendations"]
    assert stale["status"] == "STALE"
    decide(ai, stale, 409)
    rerun(ai, another["id"])
    drain()
    current, old = ai.get(url)["recommendations"]
    assert old["id"] == rec["id"] and current["status"] == "PENDING_REVIEW"
    assert current["id"] != old["id"]
    decide(ai, current)
    with Session(engine()) as db:
        assert len(list(db.scalars(select(Result)))) == 6
        (approved,) = db.scalars(
            select(Decision).where(Decision.decision == "APPROVE_NEXT")
        )
        assert approved.snapshot["candidate"]["versionIds"] == approved.evidence_ids
        assert len(approved.evidence_ids) == 2
        assert all(
            s["versionId"] in approved.evidence_ids for s in approved.snapshot["quotes"]
        )
        assert any("2027 年 3 月" in s["quote"] for s in approved.snapshot["quotes"])


@pytest.mark.parametrize("mode", ["comparison", "parent"])
def test_changed_basis_revokes_next_approval(ai, api, database, mode):
    pid, url, _doc, link, _issue, rec = pending(ai, api, database)
    current = ai.get(url)
    if mode == "comparison":
        ai.post(
            url + "/comparison", version(current, versionId=link, reason="核实四月对照")
        )
    else:
        prior = next(d for d in current["reports"] if d["kind"] == "RECHECK")
        correct(ai, prior, "更正右肺上叶结节对照资料。", [current["targetId"]])
    decide(ai, rec, 409)
    assert ai.get(url)["recommendations"][0]["status"] == "STALE"
    assert not any(f["kind"] == "NEXT_ROUND" for f in findings(ai, pid))
    assert ai.get(url)["status"] == "OPEN"
    with Session(engine()) as db:
        assert not db.scalar(
            select(Decision).where(Decision.decision == "APPROVE_NEXT")
        )


def test_manual_proposal_requires_verified_materials(doctor, nurse, bound):
    pid, patient = bound
    url, task = setup(doctor, pid, nurse)
    report = submit(patient, url, "虚构复查，建议次年复诊。")
    d = doctor.get(report)

    def body():
        return version(
            doctor.get(url),
            sourceVersionId=d["current"]["id"],
            period={"precision": "MONTH", "month": "2027-03"},
            comment="核实后建议",
        )

    doctor.post(url + "/next-suggestions", body(), status=422)
    deliver(nurse, url, task, report)
    manual = doctor.post(url + "/next-suggestions", body())
    (rec,) = doctor.get(url)["recommendations"]
    assert rec["id"] == manual["id"]
    decide(doctor, rec)
    assert doctor.get(url)["task"]["status"] == "PENDING_REVIEW"


def test_early_review_arriving_after_completion_does_not_register(doctor, nurse, bound):
    from .test_manual import completion, verify

    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    text = "右肺上叶结节与原片对照稳定。"
    v = deliver(nurse, url, task, submit(p, url, text))
    period = {"precision": "MONTH", "month": "2027-03"}
    doctor.post(
        url + "/next-suggestions",
        version(
            doctor.get(url),
            sourceVersionId=v,
            period=period,
            comment="建议明年独立复查",
        ),
    )
    (before,) = doctor.get(url)["recommendations"]
    verify(doctor, url, v, text)
    doctor.post(url + "/completion-reviews", completion(doctor.get(url), v))
    decide(doctor, before)
    after = doctor.get(url)
    (approved,) = after["recommendations"]
    assert approved["status"] == "CONFIRMED" and approved["nextRoundId"] is None
    assert doctor.get("/rounds")["total"] == 1
    data = version(
        approved, decision="APPROVE_NEXT", period=period, comment="明确登记下一轮"
    )
    endpoint = "/recommendations/" + before["id"] + "/reviews"
    doctor.post(
        endpoint,
        dict(data, registration={"roundVersion": after["version"] - 1}),
        status=409,
    )
    doctor.post(endpoint, dict(data, registration={"roundVersion": after["version"]}))
    assert doctor.get("/rounds")["total"] == 2 and p.get("/rounds")["total"] == 1
