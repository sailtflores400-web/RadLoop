"""A clock adjustment must not select superseded text or a previous plan."""

from contextlib import contextmanager
from datetime import timedelta

from sqlalchemy import event, select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.base import now
from backend.models.clinical import CaseVersion, Decision, Plan, ReportVersion
from backend.services import cases
from backend.services.reconciliation import Chart

from .test_case_basis import sheet
from .test_plans import plan as plan_input
from .test_plans import setup, version
from .test_records import file, sign, target
from .test_target_integrity import correct


@contextmanager
def clock_rollback(model):
    # Only change the insertion clock. All versions and links are created via HTTP.
    def set_clock(mapper, connection, row):
        row.created_at = now() - timedelta(hours=1)

    event.listen(model, "before_insert", set_clock)
    try:
        yield
    finally:
        event.remove(model, "before_insert", set_clock)


def test_superseded_case_and_attachment_are_no_longer_public(doctor, bound):
    pid, patient = bound
    t = dict(target(doctor, pid), label="右肺上叶结节")
    attachment = file(doctor)
    data = sheet(pid, t, fileIds=[attachment])
    initial = doctor.post("/case-sheets/publications", {"draft": data})
    path = "/case-sheets/" + initial["id"]
    old = patient.get(path)
    assert patient.get("/files/" + attachment)["file"]["id"] == attachment
    revised = sheet(pid, t, content="更正后公开内容")
    with clock_rollback(CaseVersion):
        doctor.post(
            path + "/corrections", version(initial, **revised, reason="移除旧附件")
        )
    current = patient.get(path)
    assert current["current"]["content"] == revised["content"] and not current["files"]
    assert current["publication"]["caseVersionId"] == current["currentVersionId"]
    assert current["publication"]["id"] != old["publication"]["id"]
    assert patient.get("/files/" + attachment, status=403)["code"] == "FORBIDDEN"
    history = doctor.get(path + "/versions")
    assert [v["version"] for v in history] == [2, 1]
    assert history[1]["fileIds"] == [attachment]
    assert history[1]["publication"]["status"] == "SUPERSEDED"


def test_draft_edit_and_publish_follow_the_case_version(doctor, bound):
    pid, patient = bound
    t = dict(target(doctor, pid), label="右肺上叶结节")
    draft = doctor.post("/case-sheets", sheet(pid, t))
    path = "/case-sheets/" + draft["id"]
    with clock_rollback(CaseVersion):
        latest = doctor.request(
            "PATCH", path, version(draft, **sheet(pid, t, content="修改后草稿"))
        )
    assert patient.get(path, status=403)["code"] == "FORBIDDEN"
    doctor.post(path + "/publish", version(latest))
    assert patient.get(path)["current"]["content"] == "修改后草稿"
    doctor.post(
        path + "/corrections",
        version(doctor.get(path), **sheet(pid, t, content="第三版"), reason="再次修改"),
    )
    assert [v["version"] for v in doctor.get(path + "/versions")] == [3, 2, 1]


def test_a_legacy_publication_of_an_older_draft_cannot_expose_the_new_one(
    doctor, bound, monkeypatch
):
    pid, patient = bound
    t = dict(target(doctor, pid), label="右肺上叶结节")
    draft = doctor.post("/case-sheets", sheet(pid, t))
    path = "/case-sheets/" + draft["id"]
    original_id = doctor.get(path)["currentVersionId"]
    attachment = file(doctor)
    revised = sheet(pid, t, content="未获发布的新版", fileIds=[attachment])
    latest = doctor.request("PATCH", path, version(draft, **revised))
    publish = cases.public

    # Reproduce the old publication bug through the normal transaction.
    def old_publish(ctx, c, v):
        publish(ctx, c, ctx.db.get(CaseVersion, original_id))

    with monkeypatch.context() as patch:
        patch.setattr(cases, "public", old_publish)
        doctor.post(path + "/publish", version(latest))
    current, old = doctor.get(path + "/versions")
    assert not current["publication"] and old["publication"]["status"] == "PUBLISHED"
    assert patient.get(path, status=403)["code"] == "FORBIDDEN"
    assert not patient.get("/case-sheets")["total"]
    assert patient.get("/files/" + attachment, status=403)["code"] == "FORBIDDEN"
    denied = patient.post(
        path + "/acknowledgements",
        version(doctor.get(path), publicationId=old["publication"]["id"]),
        status=409,
    )
    assert denied["code"] == "STATE_CONFLICT" and "发布" in denied["message"]
    stale = dict(
        plan_input(pid, t["id"]), caseId=draft["id"], caseVersionId=original_id
    )
    conflict = doctor.post("/followup-plans", {"plan": stale}, status=409)
    assert (
        conflict["code"] == "STATE_CONFLICT" and "病例单已更新" in conflict["message"]
    )
    assert not doctor.get("/rounds")["total"]
    doctor.post(
        path + "/corrections",
        version(doctor.get(path), **revised, reason="重新核实公开内容"),
    )
    assert patient.get(path)["current"]["version"] == 3


def test_report_view_case_and_reconciliation_use_the_same_version(doctor, bound):
    pid, patient = bound
    t = dict(target(doctor, pid), label="右肺上叶结节")
    d = sign(doctor, pid, t["id"])
    path = "/reports/" + d["id"]
    old = doctor.get(path)
    data = sheet(
        pid, t, reportIds=[d["id"]], reportVersionIds=[old["currentVersionId"]]
    )
    with clock_rollback(ReportVersion):
        correct(doctor, old, "虚构更正原文", [t["id"]])
    refused = doctor.post("/case-sheets/publications", {"draft": data}, status=409)
    assert refused["code"] == "STATE_CONFLICT" and "关联报告" in refused["message"]
    assert not patient.get("/case-sheets")["total"]
    v = doctor.get(path)["current"]
    assert v["version"] == 2 and v["previousVersionId"] == old["currentVersionId"]
    assert doctor.get("/documents")["items"][0]["currentVersionId"] == v["id"]
    with Session(engine()) as db:
        assert set(Chart(db, pid).current) == {v["id"]}
    data["reportVersionIds"] = [v["id"]]
    doctor.post("/case-sheets/publications", {"draft": data})
    assert patient.get(path)["current"]["id"] == v["id"]


def test_changed_plan_task_decision_and_publication_stay_aligned(doctor, nurse, bound):
    pid, patient = bound
    path, task = setup(doctor, pid, nurse)
    first = doctor.get(path)
    with clock_rollback(Plan):
        doctor.post(
            path + "/plan-changes",
            version(
                first,
                period={"precision": "MONTH", "month": "2026-11"},
                requirements="修订后的安排",
                comment="核实后调整",
                sourceVersionId=None,
            ),
        )
    assert patient.get(path, status=403)["code"] == "FORBIDDEN"
    updated = doctor.get(path)
    plan = updated["plan"]
    assert plan["status"] == "ACTIVE" and plan["previousId"] == first["plan"]["id"]
    assert plan["id"] == nurse.get(task)["planId"]
    with Session(engine()) as db:
        decision = db.scalars(
            select(Decision).where(Decision.decision == "CHANGE_PLAN")
        ).one()
        assert decision.snapshot["plan"] == plan["id"]
    doctor.post(path + "/publications", version(updated))
    released = patient.get(path)
    assert released["published"]["planId"] == released["plan"]["id"] == plan["id"]
    assert released["plan"]["requirements"] == "修订后的安排"
