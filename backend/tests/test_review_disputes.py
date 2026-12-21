"""Discussions, disputed evidence and signed decisions have different lifetimes."""

from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import Decision

from .test_manual import completion, deliver, submit, verify
from .test_plans import setup, version
from .test_shared_materials import pair

TEXT = "右肺上叶结节与原片对照稳定。"


def ready(doctor, nurse, bound):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    vid = deliver(nurse, url, task, submit(p, url, TEXT))
    verify(doctor, url, vid, TEXT)
    return p, url, task, vid


def ask(p, url, **details):
    return p.post(
        "/feedback",
        dict(taskId=p.get(url)["task"]["id"], content="请核实此事", **details),
    )


def respond(user, f, **kwargs):
    return user.post(
        "/feedback/" + f["id"] + "/replies", version(f, content="已经解决", **kwargs)
    )


def pending(user, f):
    return any(x["id"].startswith(f["id"]) for x in user.get("/dashboard")["todos"])


def test_reply_is_not_resolution_and_chat_does_not_invalidate_review(
    doctor, nurse, bound
):
    p, url, task, vid = ready(doctor, nurse, bound)
    before = doctor.get(url)
    f = ask(p, url)
    answered = respond(nurse, f)
    assert pending(nurse, f)
    assert doctor.get(task)["version"] == before["task"]["version"]
    assert doctor.get(url)["verification"]["current"]
    doctor.post(url + "/completion-reviews", completion(before, vid))
    assert pending(doctor, f) and not pending(nurse, f)
    respond(doctor, answered, resolve=True)
    assert not pending(doctor, f)
    assert p.get("/feedback")["items"][0]["status"] == "RESOLVED"


def test_transfer_preserves_published_signer(doctor, nurse, bound, api, database):
    p, url, _, vid = ready(doctor, nurse, bound)
    doctor.post(url + "/completion-reviews", completion(doctor.get(url), vid))
    original = p.get(url)
    other = api.login("docb", database)
    path = "/patients/" + bound[0]
    doctor.post(
        path + "/doctor-transfers",
        version(
            doctor.get(path), newDoctorId=other.get("/auth/me")["id"], reason="接手"
        ),
    )
    doctor.get(url, status=403)
    after = p.get(url)
    assert original["patient"]["doctorName"] != after["patient"]["doctorName"]
    with Session(engine()) as db:
        signed = db.scalar(
            select(Decision).where(Decision.decision == "CONFIRM_COMPLETE")
        )
        assert (
            after["resultReview"]
            == original["resultReview"]
            == {
                "name": original["patient"]["doctorName"],
                "at": signed.created_at.isoformat(),
            }
        )
    assert after["reviews"] == []


def test_submission_is_scoped_to_actual_batch(
    doctor, nurse, bound, api, database, admin
):
    p, url, _, vid = ready(doctor, nurse, bound)
    receipt = doctor.get(url)["submission"]
    assert receipt["comment"] == "请审核" and receipt["versionIds"] == [vid]
    assert receipt["author"] == nurse.get("/auth/me")["name"] and receipt["at"]
    for user in [p, nurse]:
        assert "submission" not in user.get(url)
        assert "请审核" not in str(user.get(url))
    for user in [api.login("docb", database), admin]:
        user.get(url, status=403)
    assert "请审核" not in str(doctor.get("/contacts"))
    doctor.post(
        url + "/supplement-requests",
        version(doctor.get(url), reportVersionId=vid, reason="补交"),
    )
    assert "submission" not in doctor.get(url)


@pytest.mark.parametrize("scope", ["EXAM", "REPORT", "TASK", "TARGET"])
def test_exact_scope_and_cross_round_review(doctor, nurse, bound, scope):
    p, right, _, left, other, vid = pair(
        doctor, nurse, bound, "左肺下叶结节与原片对照稳定。"
    )
    details = {"dispute": scope}
    if scope == "REPORT":
        details.update(reportVersionId=vid)
    f = ask(p, right, **details)
    answered = respond(nurse, f)
    assert pending(doctor, f)
    assert doctor.get(right)["disputes"][0]["id"] == f["id"]
    assert not doctor.get(left)["disputes"]
    doctor.post(
        left + "/report-links",
        version(doctor.get(left), reportVersionId=vid, comment="同次检查"),
    )
    shared = scope in ("EXAM", "REPORT")
    assert bool(doctor.get(left)["disputes"]) == shared
    assert "disputes" not in p.get(left) and "disputes" not in nurse.get(left)
    issue = "/feedback/" + f["id"] + "/replies"
    nurse.post(issue, version(answered, content="越权", resolve=True), status=403)
    doctor.post(issue, version(f, content="已过期", resolve=True), status=409)
    nurse.post(
        other + "/submit-review",
        version(nurse.get(other), reportVersionIds=[vid], comment="请审核左侧"),
    )
    sid = vid
    verify(doctor, left, sid, "左肺下叶结节与原片对照稳定。")
    complete = completion(doctor.get(left), sid)
    if shared:
        doctor.post(left + "/completion-reviews", complete, status=409)
    else:
        doctor.post(left + "/completion-reviews", complete)
    body = version(answered, content="已按原件核实", resolve=True)
    saved = doctor.post(issue, body, key="same-confirmation")
    assert doctor.post(issue, body, key="same-confirmation") == saved
    assert not pending(doctor, f) and not doctor.get(left)["disputes"]
    if shared:
        doctor.post(left + "/completion-reviews", completion(doctor.get(left), sid))
    assert p.get(left)["result"]


def test_late_dispute_requires_independent_signed_review(
    doctor, nurse, bound, api, database
):
    p, url, _, vid = ready(doctor, nurse, bound)
    doctor.post(url + "/completion-reviews", completion(doctor.get(url), vid))
    first = p.get(url)
    f = ask(p, url, dispute="REPORT", reportVersionId=vid)
    paused = p.get(url)
    assert (
        paused["resultUnderReview"]
        and not paused["result"]
        and "resultReview" not in paused
    )
    assert doctor.get(url)["disputes"][0]["id"] == f["id"]
    item = next(
        a for a in doctor.get("/audit-findings")["items"] if vid in a["versionIds"]
    )
    endpoint = "/audit-findings/" + item["id"] + "/correction-reviews"
    body = version(
        item,
        roundVersion=paused["version"],
        versionIds=item["versionIds"],
        result="补充复核结论",
        comment="复核原依据",
    )
    doctor.post(endpoint, body, status=409)
    other = api.login("docb", database)
    path = "/patients/" + bound[0]
    doctor.post(
        path + "/doctor-transfers",
        version(
            doctor.get(path), newDoctorId=other.get("/auth/me")["id"], reason="接手"
        ),
    )
    assert pending(other, f)
    doctor.post(
        "/feedback/" + f["id"] + "/replies",
        version(f, resolve=True, content="越权"),
        status=403,
    )
    respond(other, f, resolve=True)
    assert not p.get(url)["result"]
    other.post(endpoint, dict(body, roundVersion=other.get(url)["version"]))
    restored = p.get(url)
    assert restored["result"] == body["result"]
    assert restored["resultReview"]["name"] == other.get("/auth/me")["name"]
    assert restored["completedAt"] == first["completedAt"]
    assert restored["resultReview"] != first["resultReview"]
    with Session(engine()) as db:
        (original,) = db.scalars(
            select(Decision).where(Decision.decision == "CONFIRM_COMPLETE")
        )
        assert original.comment == first["result"]


def test_dispute_competing_with_completion(doctor, nurse, bound):
    p, url, _, vid = ready(doctor, nurse, bound)
    before = doctor.get(url)
    with ThreadPoolExecutor(2) as pool:
        close = pool.submit(
            doctor.api.post,
            "/api/v1" + url + "/completion-reviews",
            json=completion(before, vid),
            headers={
                "Authorization": "Bearer " + doctor.token,
                "Idempotency-Key": "competing-completion",
            },
        )
        f = ask(p, url, dispute="EXAM")
        status = close.result().status_code
    assert status in (200, 409)
    current = p.get(url)
    assert not current["result"]
    assert current["resultUnderReview"] == (status == 200)
    assert doctor.get(url)["disputes"][0]["id"] == f["id"]
    with Session(engine()) as db:
        signed = list(
            db.scalars(select(Decision).where(Decision.decision == "CONFIRM_COMPLETE"))
        )
        assert len(signed) == int(status == 200)


def test_no_implicit_report_disclosure_and_no_wrong_round(doctor, nurse, bound):
    p, right, _, left, _, vid = pair(doctor, nurse, bound)
    body = {
        "taskId": p.get(left)["task"]["id"],
        "content": "材料错误",
        "dispute": "REPORT",
    }
    p.post("/feedback", body, status=422)
    p.post("/feedback", dict(body, reportVersionId=vid), status=403)
    p.post("/feedback", dict(body, dispute="TASK", reportVersionId=vid), status=422)
    proxy = submit(nurse, left, "院内代交原文")
    private = nurse.get(proxy)["current"]["id"]
    p.post("/feedback", dict(body, reportVersionId=private), status=403)
    f = ask(p, left)
    nurse.post(
        "/feedback/" + f["id"] + "/escalate",
        version(f, comment="院内转交", dispute="REPORT", reportVersionId=private),
    )
    assert private not in str(p.get("/feedback")) and "院内转交" not in str(
        p.get("/feedback")
    )
    assert doctor.get(left)["disputes"][0]["reportVersionId"] == private
    assert not doctor.get(right)["disputes"]


def test_replaced_report_only_blocks_if_used(doctor, nurse, bound):
    p, right, _, left, other, vid = pair(doctor, nurse, bound)
    doctor.post(
        left + "/report-links",
        version(doctor.get(left), reportVersionId=vid, comment="共用同次检查"),
    )
    text = "左肺下叶结节与原片对照稳定。"
    doc = submit(p, left, text, vid, signed_at="2026-09-13T11:30:00+08:00")
    sid = deliver(nurse, left, other, doc)
    verify(doctor, left, sid, text)
    complete = completion(doctor.get(left), sid)
    ask(p, right, dispute="REPORT", reportVersionId=vid)
    assert not doctor.get(left)["disputes"]
    doctor.post(left + "/completion-reviews", complete)
    assert p.get(left)["result"]
    exam = ask(p, right, dispute="EXAM")
    assert not p.get(left)["result"] and p.get(left)["resultUnderReview"]
    assert doctor.get(left)["disputes"][0]["id"] == exam["id"]
    assert not p.get(right)["resultUnderReview"]


def test_old_registration_form_and_late_inquiry(doctor, nurse, bound):
    p, url, _, vid = ready(doctor, nurse, bound)
    old = doctor.get(url)
    ask(p, url)
    doctor.post(url + "/completion-reviews", completion(old, vid))
    assert p.get(url)["result"]
    f = p.post(
        "/feedback",
        {
            "taskId": old["task"]["id"],
            "content": "【医院或检查日期有误】登记检查日 2026-09-12。旧页面仍可反馈。",
        },
    )
    assert p.get(url)["resultUnderReview"]
    assert doctor.get(url)["disputes"][0]["dispute"] == "EXAM"
    respond(doctor, f)
    assert pending(doctor, f)


def test_new_submission_does_not_inherit_previous_nurse_comment(doctor, nurse, bound):
    p, url, task, vid = ready(doctor, nurse, bound)
    doctor.post(
        url + "/supplement-requests",
        version(doctor.get(url), reportVersionId=vid, reason="补交"),
    )
    doc = submit(p, url, TEXT, vid, signed_at="2026-09-13T11:30:00+08:00")
    d = nurse.get(doc)
    nurse.post(doc + "/checks", version(d, matches=True, comment="核对备注"))
    sid = d["current"]["id"]
    nurse.post(
        task + "/submit-review",
        version(nurse.get(task), reportVersionIds=[sid], comment="新的交班说明"),
    )
    note = doctor.get(url)["submission"]
    assert note["comment"] == "新的交班说明" and note["versionIds"] == [sid]
    assert "新的交班说明" not in str(p.get(url))
    assert "新的交班说明" not in str(nurse.get("/contacts"))
