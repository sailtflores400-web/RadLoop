"""A case publication can supply context, but cannot publish or close an arrangement."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import Decision

from .test_plans import plan, setup, version
from .test_records import sign, target


def sheet(pid, t, **overrides):
    return {
        "patientId": pid,
        "exam": "胸部 CT",
        "examDate": "2026-01-10",
        "department": "虚构科室",
        "reportIds": [],
        "reportVersionIds": [],
        "fileIds": [],
        "content": "虚构病例原件",
        "opinion": "人工核实",
        "targetId": t["id"],
        "targetLabel": t["label"],
        "period": None,
        "requirements": "",
        **overrides,
    }


def test_assign_only_published_case_on_same_target(doctor, bound):
    pid, p = bound
    t = target(doctor, pid)
    other = target(doctor, pid)
    data = sheet(pid, dict(t, label="右肺上叶结节"))
    draft = doctor.post("/case-sheets", data)
    path = "/case-sheets/" + draft["id"]
    body = plan(pid, t["id"])
    body["caseId"] = draft["id"]
    doctor.post("/followup-plans", {"plan": body}, status=422)
    doctor.post(path + "/publish", version(draft))
    vid = doctor.get(path)["currentVersionId"]
    doctor.post("/followup-plans", {"plan": body}, status=409)
    body["caseVersionId"] = vid
    doctor.post(
        "/followup-plans", {"plan": dict(body, targetId=other["id"])}, status=422
    )
    public = doctor.get(path)
    doctor.post(
        path + "/corrections",
        version(public, **dict(data, opinion="重新核对"), reason="复核病史"),
    )
    doctor.post("/followup-plans", {"plan": body}, status=409)
    body["caseVersionId"] = doctor.get(path)["currentVersionId"]
    before = p.get(path)
    p.post(
        path + "/acknowledgements",
        version(before, publicationId=before["publication"]["id"]),
    )
    created = doctor.post("/followup-plans", {"plan": body})
    current = doctor.get("/rounds/" + created["id"])
    assert current["plan"]["caseVersionId"] == body["caseVersionId"]
    assert not p.get(path)["roundId"] and not current["published"]
    with Session(engine()) as db:
        decision = db.scalar(select(Decision).where(Decision.round_id == created["id"]))
        assert decision.snapshot["caseVersion"] == body["caseVersionId"]


def test_case_association_follows_explicit_target_not_label(doctor, nurse, bound):
    pid, p = bound
    url, _task = setup(doctor, pid, nurse)
    r = doctor.get(url)
    other = target(doctor, pid)
    same_label = sheet(pid, dict(other, label="右肺上叶结节"))
    doctor.post("/case-sheets/publications", {"draft": same_label})
    assert doctor.get(url)["caseId"] is None
    data = sheet(pid, r["target"])
    c = doctor.post("/case-sheets/publications", {"draft": data})
    path = "/case-sheets/" + c["id"]
    assert doctor.get(path)["roundId"] == r["id"]
    assert p.get(url)["caseId"] == c["id"] and nurse.get(path)["roundId"] == r["id"]
    assert doctor.get(url)["plan"] == r["plan"]
    doctor.post(path + "/corrections", version(c, **same_label, reason="更正关联病灶"))
    nurse.get(path, status=403)
    assert not p.get(url)["caseId"]
    after = doctor.get(url)
    assert after["version"] == r["version"] + 2
    # The two audited changes affect only the parent round embedded in the view.
    expected_parent = dict(
        r["task"]["round"], version=after["version"], updatedAt=after["updatedAt"]
    )
    assert after["task"] == dict(r["task"], round=expected_parent)
    assert p.get(url)["published"]["id"] == r["published"]["id"]


def test_case_rejects_crossed_document_and_version_pairs(doctor, bound):
    pid, _ = bound
    t = target(doctor, pid)
    ids = [sign(doctor, pid, t["id"])["id"] for _ in range(2)]
    versions = [doctor.get("/reports/" + i)["current"]["id"] for i in ids]
    data = sheet(
        pid,
        dict(t, label="右肺上叶结节"),
        reportIds=ids,
        reportVersionIds=list(reversed(versions)),
    )
    doctor.post("/case-sheets", data, status=409)
    assert not doctor.get("/case-sheets")["items"]


def test_changed_case_cannot_silently_confirm_old_draft(doctor, bound):
    pid, p = bound
    t = target(doctor, pid)
    data = sheet(pid, dict(t, label="右肺上叶结节"))
    c = doctor.post("/case-sheets/publications", {"draft": data})
    path = "/case-sheets/" + c["id"]
    b = dict(
        plan(pid, t["id"]),
        caseId=c["id"],
        caseVersionId=doctor.get(path)["currentVersionId"],
    )
    r = doctor.post("/followup-plans/drafts", {"plan": b})
    url = "/rounds/" + r["id"]
    doctor.post(
        path + "/corrections",
        version(c, **dict(data, opinion="原件更正"), reason="核对关联"),
    )
    doctor.post(
        url + "/plan-confirmation", version(r, comment="原件未重新核实"), status=409
    )
    assert not p.get("/rounds")["items"]
    b["caseVersionId"] = doctor.get(path)["currentVersionId"]
    revised = doctor.request("PATCH", url + "/draft", version(doctor.get(url), plan=b))
    doctor.post(
        url + "/plan-confirmation", version(revised, comment="复核新原件后确认")
    )
    current = doctor.get(url)
    assert current["plan"]["caseVersionId"] == b["caseVersionId"]
    assert len(current["plans"]) == 2
