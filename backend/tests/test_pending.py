"""T1/T2/T3. Facts arriving out of order must remain actionable."""

import json
from copy import deepcopy

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import ROOT, engine
from backend.models.clinical import Decision
from backend.worker import step

from .conftest import Client
from .test_inference import (
    CONFIG,
    add_report,
    book,
    calls,
    drain,
    findings,
    ledger,
    record,
    sample,
)
from .test_lifecycle import book as nurse_booking
from .test_manual import deliver, submit
from .test_plans import plan, setup, version
from .test_records import target


def cancel(doctor, url):
    doctor.post(
        url + "/cancellation",
        version(
            doctor.get(url),
            reason="核实原件后取消",
            booking="无",
            feedback="无",
            materials="停止收集",
            handover="无",
        ),
    )


def test_booking_arrives_after_task(doctor, bound, nurse):
    pid, p = bound
    url, path = setup(doctor, pid, nurse)
    before = nurse.get(path)
    current = doctor.get(url)
    t = current["target"]
    unrelated = book(doctor, pid, target(doctor, pid, "左肺下叶结节"), code="B2")
    first = book(doctor, pid, t)
    assert not p.get(url)["appointments"]
    assert not nurse.get("/appointments")["items"]
    select_url = url + "/appointment-selection"
    doctor.post(
        select_url,
        version(current, appointmentId=unrelated["id"], reason="错误归属"),
        status=422,
    )
    doctor.post(
        select_url, version(current, appointmentId=first["id"], reason="核实同一部位号")
    )
    assert p.get(url)["appointments"][0]["id"] == first["id"]
    assert (
        nurse.get(path)["id"] == before["id"]
        and nurse.get(path)["appointmentId"] == first["id"]
    )
    assert len(nurse.get("/appointments")["items"]) == 1
    assert doctor.get("/appointments")["items"][0]["targetId"] == t["id"]


def test_out_of_window_booking_blocks_republication(doctor, nurse, bound):
    pid, p = bound
    url, path = setup(doctor, pid, nurse)
    ap = nurse_booking(nurse, path)
    current = doctor.get(url)
    doctor.post(
        url + "/plan-changes",
        version(
            current,
            period={"precision": "MONTH", "month": "2026-11"},
            requirements="正式变更",
            comment="主动调整",
            sourceVersionId=None,
        ),
    )
    doctor.post(url + "/publications", version(doctor.get(url)), status=409)
    assert nurse.get(path)["appointment"]["status"] == "BOOKED"
    nurse.post(
        "/appointments/" + ap["id"] + "/cancel", version(ap, reason="经外院核实已取消")
    )
    doctor.post(url + "/publications", version(doctor.get(url)))
    assert not p.get(url)["task"]["appointmentId"]


def test_discarded_draft_does_not_resolve_independent_finding(ai):
    pid, t = record(ai)
    ledger(ai, t)
    vid = add_report(ai, pid, t)
    drain()
    assert findings(ai, pid)[0]["kind"] == "MISSING"
    draft = ai.post("/followup-plans/drafts", {"plan": plan(pid, t["id"], vid)})
    ai.post(
        "/rounds/" + draft["id"] + "/draft-discard",
        version(draft, reason="草稿输入错误"),
    )
    ledger(ai, ai.get("/followup-targets")["items"][0])
    drain()
    (f,) = findings(ai, pid)
    assert not f["roundId"] and f["kind"] == "MISSING" and calls(pid) == 1


def test_cancel_retires_next_action_preserving_approval(doctor, nurse, bound):
    pid, p = bound
    url, path = setup(doctor, pid, nurse)
    v = deliver(nurse, url, path, submit(p, url, "虚构建议，下一轮待核查。"))
    period = {"precision": "MONTH", "month": "2027-03"}
    rec = doctor.post(
        url + "/next-suggestions",
        version(doctor.get(url), period=period, sourceVersionId=v, comment="独立推荐"),
    )
    doctor.post(
        "/recommendations/" + rec["id"] + "/reviews",
        version(rec, decision="APPROVE_NEXT", period=period, comment="提前批准"),
    )
    cancel(doctor, url)
    (original,) = doctor.get(url)["recommendations"]
    assert original["status"] == "STALE" and not original["nextRoundId"]
    assert not any(
        item["kind"] == "独立审核" for item in doctor.get("/dashboard")["todos"]
    )
    with Session(engine()) as db:
        assert db.scalar(select(Decision).where(Decision.decision == "APPROVE_NEXT"))


@pytest.mark.parametrize(
    "mode",
    ["wrong_clause", "conflicting_dates", "uncertain_replacement", "oversized_exam"],
)
def test_addendum_needs_exact_same_statement_and_unambiguous_proposal(
    ai, doctor, nurse, bound, database, mode
):
    pid, patient = bound
    p = Client(ai.api, patient.token)
    url, path = setup(doctor, pid, nurse)
    active = ai.login("nurse", database)
    original, corrected = sample("addendum")["documents"]
    vid = deliver(active, url, path, submit(p, url, original["text"]))
    drain()
    ai.post(
        url + "/supplement-requests",
        version(ai.get(url), reportVersionId=vid, reason="需核实右侧原目标"),
    )
    deliver(
        active,
        url,
        path,
        submit(p, url, corrected["text"], vid, signed_at="2026-09-13T11:30:00+08:00"),
    )
    response = json.loads(
        (ROOT / "inference/examples/responses/addendum.json").read_bytes()
    )
    fact = response["candidates"][0]
    if mode == "wrong_clause":
        fact["replaces"]["quote"] = original["text"].split("。")[0] + "。"
    elif mode == "uncertain_replacement":
        fact["action"] = "uncertain"
    elif mode == "oversized_exam":
        fact["next"]["exam"] = "胸" * 81
    else:
        other = deepcopy(fact)
        other["next"]["timing"]["value"] = "2027-09"
        response["candidates"].append(other)
    for _ in range(8):
        if not step(
            CONFIG, "review-only", provider=lambda *_: json.dumps(response).encode()
        ):
            break
    issues = findings(ai, pid)
    assert any(i["kind"] == "DATA_GAP" for i in issues)
    assert not any(i["kind"] == "NEXT_ROUND" for i in issues)
    if mode not in ("conflicting_dates", "oversized_exam"):
        assert any(i["kind"] == "INSUFFICIENT" for i in issues)
    detail = ai.get(url)
    assert (
        not detail["recommendations"] and detail["task"]["status"] == "PENDING_REVIEW"
    )
    assert not p.get(url)["result"]
