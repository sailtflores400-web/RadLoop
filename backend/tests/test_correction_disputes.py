"""A replacement version may itself be disputed before anyone signs it."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import Decision

from .test_inference import findings
from .test_manual import completion, deliver, submit, verify
from .test_plans import setup, version
from .test_review_disputes import TEXT, ask, pending, respond
from .test_shared_materials import pair
from .test_target_integrity import correct


def amend(doctor, report, text=TEXT + "复核记录更正。", targets=()):
    correct(doctor, doctor.get(report), text, list(targets))
    return doctor.get(report)["current"]["id"]


def corrected(doctor, nurse, bound):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    report = submit(p, url, TEXT)
    original = deliver(nurse, url, task, report)
    verify(doctor, url, original, TEXT)
    doctor.post(url + "/completion-reviews", completion(doctor.get(url), original))
    return url, report, amend(doctor, report)


def review(doctor, url, item):
    return "/audit-findings/" + item["id"] + "/correction-reviews", version(
        item,
        roundVersion=doctor.get(url)["version"],
        versionIds=item["versionIds"],
        result="已按更正原件复核",
        comment="内部核对说明",
    )


def paused(patient, url):
    r = patient.get(url)
    assert r["status"] == r["task"]["status"] == "COMPLETED"
    assert r["resultUnderReview"] and not r["result"] and "resultReview" not in r
    assert "disputes" not in r and "内部核对说明" not in str(r)
    return r


def test_disputed_replacement_requires_resolution_then_review(doctor, nurse, bound):
    pid, p = bound
    url, _, v2 = corrected(doctor, nurse, bound)
    first = paused(p, url)
    (item,) = findings(doctor, pid)
    f = respond(doctor, ask(p, url), dispute="REPORT", reportVersionId=v2)
    endpoint, body = review(doctor, url, item)
    doctor.post(endpoint, body, status=409)
    assert paused(p, url)["version"] == body["roundVersion"]
    assert pending(doctor, f) and item in findings(doctor, pid)
    (dispute,) = doctor.get(url)["disputes"]
    assert dispute["id"] == f["id"] and dispute["reportVersionId"] == v2
    reply = respond(doctor, f)
    doctor.post(*review(doctor, url, item), status=409)
    with Session(engine()) as db:
        assert not db.scalar(
            select(Decision).where(Decision.decision == "REVIEW_CORRECTION")
        )
    respond(doctor, reply, resolve=True)
    paused(p, url)
    assert not doctor.get(url)["disputes"]
    path, fresh = review(doctor, url, item)
    signed = doctor.post(path, fresh, key="sign-correction")
    assert doctor.post(path, fresh, key="sign-correction") == signed
    doctor.post(path, fresh, status=409)
    after = p.get(url)
    assert (
        after["result"] == fresh["result"]
        and after["completedAt"] == first["completedAt"]
    )
    assert after["resultReview"]["name"] == doctor.get("/auth/me")["name"]
    with Session(engine()) as db:
        (record,) = db.scalars(
            select(Decision).where(Decision.decision == "REVIEW_CORRECTION")
        )
        assert record.evidence_ids[-1] == v2


def test_an_unadopted_revision_does_not_block_its_replacement(doctor, nurse, bound):
    pid, p = bound
    url, report, v2 = corrected(doctor, nurse, bound)
    (old,) = findings(doctor, pid)
    stale = review(doctor, url, old)
    f = respond(doctor, ask(p, url), dispute="REPORT", reportVersionId=v2)
    v3 = amend(doctor, report, TEXT + "第三版。")
    doctor.post(*stale, status=409)
    (current,) = findings(doctor, pid)
    assert current["versionIds"][-1] == v3 and not doctor.get(url)["disputes"]
    chat = ask(p, url)
    doctor.post(*review(doctor, url, current))
    assert p.get(url)["result"] and pending(doctor, f) and pending(doctor, chat)


@pytest.mark.parametrize("shared", [True, False])
def test_only_rounds_adopting_shared_correction_are_blocked(
    doctor, nurse, bound, shared
):
    left_text = "左肺下叶结节与原片对照稳定。"
    p, right, _, left, other, vid = pair(doctor, nurse, bound, TEXT + left_text)
    report = "/reports/" + doctor.get(right)["reports"][0]["id"]
    doctor.post(
        left + "/report-links",
        version(doctor.get(left), reportVersionId=vid, comment="同次检查"),
    )
    nurse.post(
        other + "/submit-review",
        version(nurse.get(other), reportVersionIds=[vid], comment="核对共用件"),
    )
    verify(doctor, right, vid, TEXT)
    verify(doctor, left, vid, left_text, start=len(TEXT))
    for url in (left, right):
        doctor.post(url + "/completion-reviews", completion(doctor.get(url), vid))
    targets = [] if shared else [doctor.get(right)["targetId"]]
    v2 = amend(doctor, report, TEXT + left_text + "更正右侧记录。", targets)
    f = respond(doctor, ask(p, right), dispute="REPORT", reportVersionId=v2)
    items = findings(doctor, bound[0])
    assert len(items) == (2 if shared else 1)
    if not shared:
        assert p.get(left)["result"] and not doctor.get(left)["disputes"]
    for item in items:
        url = "/rounds/" + item["roundId"]
        doctor.post(*review(doctor, url, item), status=409)
        assert doctor.get(url)["disputes"][0]["id"] == f["id"]
        paused(p, url)
    respond(doctor, f, resolve=True)
    for item in items:
        url = "/rounds/" + item["roundId"]
        paused(p, url)
        doctor.post(*review(doctor, url, item))
        assert p.get(url)["result"]


def test_dispute_racing_a_review_never_leaves_a_public_result(
    doctor, nurse, bound, api, database
):
    pid, p = bound
    url, _, v2 = corrected(doctor, nurse, bound)
    f = ask(p, url)
    other = api.login("doc", database)
    (item,) = findings(doctor, pid)
    path, body = review(other, url, item)
    start = Barrier(2)

    def sign():
        start.wait(timeout=10)
        return other.api.post(
            "/api/v1" + path,
            json=body,
            headers={
                "Authorization": "Bearer " + other.token,
                "Idempotency-Key": "second-session",
            },
        ).status_code

    with ThreadPoolExecutor(2) as pool:
        request = pool.submit(sign)
        start.wait(timeout=10)
        respond(doctor, f, dispute="REPORT", reportVersionId=v2)
        assert request.result() in (200, 409)
    paused(p, url)
    assert doctor.get(url)["disputes"][0]["id"] == f["id"]
    assert pending(doctor, f) and findings(doctor, pid)


def test_two_objections_and_transfer_invalidate_an_open_review(
    doctor, nurse, bound, api, database
):
    pid, p = bound
    url, _, v2 = corrected(doctor, nurse, bound)
    (item,) = findings(doctor, pid)
    flags = [
        respond(doctor, ask(p, url), dispute="REPORT", reportVersionId=v2)
        for _ in range(2)
    ]
    other = api.login("docb", database)
    path = "/patients/" + pid
    doctor.post(
        path + "/doctor-transfers",
        version(
            doctor.get(path), newDoctorId=other.get("/auth/me")["id"], reason="移交复核"
        ),
    )
    before = review(other, url, item)
    doctor.post(*before, status=403)
    assert {f["id"] for f in other.get(url)["disputes"]} == {f["id"] for f in flags}
    respond(other, flags[0], resolve=True)
    stale = review(other, url, item)
    other.post(*stale, status=409)
    respond(other, flags[1], resolve=True)
    other.post(*stale, status=409)
    paused(p, url)
    other.post(*review(other, url, item))
    assert p.get(url)["resultReview"]["name"] == other.get("/auth/me")["name"]
