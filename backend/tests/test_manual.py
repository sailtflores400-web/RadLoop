from concurrent.futures import ThreadPoolExecutor

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import Decision
from backend.models.work import Job

from .test_plans import setup, version
from .test_records import file


def submit(p, url, content, parent=None, day="2026-09-12", *, signed_at=None):
    task = p.get(url)["task"]
    b = version(
        task,
        taskId=task["id"],
        hospital="虚构院外",
        examDate=day,
        signedAt=signed_at or day + "T11:30:00+08:00",
        fileIds=[file(p)],
        content=content,
        supplementsVersionId=parent,
    )
    d = p.post("/reports", b)
    return "/reports/" + d["id"]


def deliver(nurse, url, task, doc):
    d = nurse.get(doc)
    nurse.post(doc + "/checks", version(d, matches=True, comment="院外资料完整"))
    vid = d["current"]["id"]
    nurse.post(
        task + "/submit-review",
        version(nurse.get(task), reportVersionIds=[vid], comment="请审核"),
    )
    return vid


def verify(
    doctor,
    url,
    vid,
    quote,
    *,
    status=200,
    bridge=None,
    start=0,
    anchor="虚构原文，建议对照复查。",
):
    r = doctor.get(url)
    body = version(
        r,
        comment="病灶标识及对照已核实",
        targetId=r["targetId"],
        evidenceIds=[vid],
        attribution=[
            {
                "versionId": vid,
                "quote": quote,
                "start": start,
                "end": start + len(quote),
            }
        ],
        anchorVersionId=r["plan"]["sourceVersionId"],
        anchorQuote=anchor,
    )
    if not r["plan"]["sourceVersionId"]:
        body.pop("anchorVersionId")
        body.pop("anchorQuote")
    if bridge:
        body.update(comparisonVersionId=bridge[0], comparisonQuote=bridge[1])
    return doctor.post(url + "/target-reviews", body, status=status)


def completion(r, vid):
    return version(
        r,
        decision="CONFIRM_COMPLETE",
        evidenceIds=[vid],
        comment="本轮虚构结论，已复核。",
    )


def test_manual_closed_loop(doctor, bound, nurse):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    r = p.get(url)
    assert r["published"] and not r["appointments"]
    (receipt,) = [t for t in p.get("/dashboard")["todos"] if t["kind"] == "回执"]
    assert receipt["route"] == "/patient/followups/" + r["id"]
    assert receipt["detail"] == "右肺上叶结节 · 第 1 轮 · " + r["plan"]["exam"]
    p.post(url + "/acknowledgements", version(r, publicationId=r["published"]["id"]))
    assert not any(t["kind"] == "回执" for t in p.get("/dashboard")["todos"])
    nurse.post(
        "/contacts",
        version(
            nurse.get(task), taskId=r["task"]["id"], kind="PHONE", content="确认检查"
        ),
    )
    nurse.post(
        "/appointments",
        version(
            nurse.get(task),
            taskId=r["task"]["id"],
            date="2026-09-10",
            slot="09:30",
            hospital="虚构院外",
        ),
    )
    ap = p.get(url)["appointments"][0]
    change = p.post(
        "/reschedule-requests",
        version(
            ap,
            appointmentId=ap["id"],
            desiredDate="2026-09-12",
            reason="申请改期",
            notes="",
        ),
    )
    assert p.get(url)["appointments"][0]["date"] == "2026-09-10"
    desk = nurse.get("/dashboard")
    (todo,) = [t for t in desk["todos"] if t["kind"] == "预约"]
    assert todo["route"] == "/nurse/tasks/" + r["id"]
    assert "右肺上叶结节 · 第 1 轮 · 申请 2026-09-12" in todo["detail"]
    (pending,) = [m for m in desk["metrics"] if m["label"] == "待协调"]
    assert pending["value"] == 1
    assert pending["route"] == "/nurse/appointments?tab=changes&status=PENDING"
    nurse.post(
        "/reschedule-requests/" + change["id"] + "/approve",
        version(change, comment="已与检查科室核实"),
    )
    assert p.get(url)["appointments"][0]["date"] == "2026-09-12"
    assert not any(t["kind"] == "预约" for t in nurse.get("/dashboard")["todos"])
    feedback = p.post(
        "/feedback", {"taskId": r["task"]["id"], "content": "院外材料要求"}
    )
    path = "/feedback/" + feedback["id"]
    f = nurse.post(path + "/escalate", version(feedback, comment="内部说明"))
    doctor.post(path + "/replies", version(f, content="完整文字报告"))
    assert "内部说明" not in str(p.get("/feedback"))
    nurse.post(
        task + "/examination",
        version(nurse.get(task), date="2026-09-12", hospital="虚构院外"),
    )
    assert not p.get(url)["reports"] and p.get(url)["examinedAt"] == "2026-09-12"
    assert p.get(url)["materialReceipt"] == "NONE"
    negative = "右肺上叶结节本次未评价。"
    doc = submit(p, url, negative)
    assert p.get(url)["materialReceipt"] == "PENDING_CHECK"
    vid = deliver(nurse, url, task, doc)
    assert p.get(url)["materialReceipt"] == "VERIFIED"
    rejected = doctor.post(
        url + "/completion-reviews", completion(doctor.get(url), vid), status=409
    )
    assert rejected["code"] == "REVIEW_REQUIRED"
    assert doctor.get(url)["task"]["status"] == "PENDING_REVIEW"
    verify(doctor, url, vid, negative, status=409)
    doctor.post(
        url + "/supplement-requests",
        version(doctor.get(url), reportVersionId=vid, reason="请补充原目标评价"),
    )
    assert p.get(url)["task"]["needsSupplement"]
    first = p.get("/dashboard")["todos"][0]
    assert first["kind"] == "补证" and first["detail"] == receipt["detail"]
    assert "右肺上叶结节" in nurse.get("/dashboard")["todos"][0]["detail"]
    positive = "右肺上叶结节与原片对照稳定。"
    task_before = p.get(url)["task"]
    for hospital, day in [("虚构院外", "2026-09-13"), ("虚构乙院", "2026-09-12")]:
        p.post(
            "/reports",
            version(
                task_before,
                taskId=task_before["id"],
                hospital=hospital,
                examDate=day,
                signedAt=None,
                fileIds=[file(p)],
                content=positive,
                supplementsVersionId=vid,
            ),
            status=422,
        )
        assert p.get(url)["task"] == task_before
    doc2 = submit(p, url, positive, vid, signed_at="2026-09-13T11:30:00+08:00")
    assert nurse.get(doc2)["examDate"] == "2026-09-12"
    sid = deliver(nurse, url, task, doc2)
    verify(doctor, url, sid, positive)
    r = doctor.get(url)
    with ThreadPoolExecutor(2) as pool:

        def finish(i):
            return doctor.api.post(
                "/api/v1" + url + "/completion-reviews",
                json=completion(r, sid),
                headers={
                    "Authorization": "Bearer " + doctor.token,
                    "Idempotency-Key": "complete" + str(i),
                },
            )

        assert sorted(r.status_code for r in pool.map(finish, range(2))) == [200, 409]
    done = p.get(url)
    assert (
        done["status"] == "COMPLETED"
        and done["result"]
        and done["appointments"][0]["status"] == "FULFILLED"
    )
    assert not done["reviews"] and not done["contacts"] and not done["recommendations"]
    nurse.get(url, status=403)
    with Session(engine()) as db:
        decisions = db.scalars(
            select(Decision).where(
                Decision.patient_id == pid, Decision.decision == "CONFIRM_COMPLETE"
            )
        ).all()
        assert len(decisions) == 1
        assert set(decisions[0].snapshot["versions"]) == {vid, sid}
        assert not db.scalar(select(Job).where(Job.patient_id == pid))
