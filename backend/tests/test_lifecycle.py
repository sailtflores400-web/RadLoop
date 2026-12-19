"""T1. Publication, task, hospital coordination and patient outcome have distinct lives."""

from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import Decision, Receipt
from backend.models.execution import Activity, Appointment, Handover, Reschedule
from backend.models.identity import Notice
from backend.services.query import bounds

from .test_plans import setup, version


def book(nurse, task):
    t = nurse.get(task)
    return nurse.post(
        "/appointments",
        version(t, taskId=t["id"], date="2026-09-10", slot="上午", hospital="虚构外院"),
    )


def test_notice_tracks_one_publication_without_rewriting_history(doctor, bound, nurse):
    pid, p = bound
    first, _ = setup(doctor, pid, nurse)
    other, _ = setup(doctor, pid, nurse)

    def notices():
        return {n["route"]: n for n in p.get("/notifications")["items"]}

    route = "/patient/followups/" + first.split("/")[-1]
    other_route = "/patient/followups/" + other.split("/")[-1]
    prior = notices()[route]
    assert not prior["readAt"] and "待确认" in prior["title"]
    p.post("/notifications/" + prior["id"] + "/read", version(prior))
    assert notices()[route]["readAt"] and "待确认" in notices()[route]["title"]
    r = p.get(first)
    p.post(first + "/acknowledgements", version(r, publicationId=r["published"]["id"]))
    current = notices()
    assert "已确认收到" in current[route]["title"] and "待确认" not in str(
        current[route]
    )
    assert (
        "待确认" in current[other_route]["title"] and not current[other_route]["readAt"]
    )
    second = p.get(other)
    p.post(
        other + "/acknowledgements",
        version(second, publicationId=second["published"]["id"]),
    )
    unread = notices()[other_route]
    assert "已确认收到" in unread["title"] and not unread["readAt"]
    with Session(engine()) as db:
        assert db.get(Notice, prior["id"]).title == prior["title"]
    stored = doctor.post(first + "/withdraw", version(doctor.get(first), reason="核对"))
    assert route not in notices()
    doctor.post(first + "/publications", version(stored))
    assert (
        "待确认" in notices()[route]["title"] and notices()[route]["id"] != prior["id"]
    )
    assert not p.get(first)["published"]["receivedAt"]


def test_pending_request_keeps_coordination_private_after_plan_change(
    doctor, bound, nurse
):
    pid, patient = bound
    url, task = setup(doctor, pid, nurse)
    appointment = book(nurse, task)
    changes = "/reschedule-requests"
    request = patient.post(
        changes,
        version(
            appointment,
            appointmentId=appointment["id"],
            desiredDate="2026-10-10",
            reason="虚构时间冲突",
            notes="",
        ),
    )
    path = changes + "/" + request["id"]
    internal = "内部意见交主管医生"
    nurse.post(path + "/coordinate", version(request, comment=internal))
    assert internal not in str(patient.get(changes))
    doctor.post(
        url + "/plan-changes",
        version(
            doctor.get(url),
            period={"precision": "RANGE", "start": "2026-09-01", "end": "2026-10-31"},
            requirements="正式变更",
            comment="扩大期间",
            sourceVersionId=None,
        ),
    )
    patient.get(url, status=403)
    doctor.post(url + "/publications", version(doctor.get(url)))
    current = doctor.get(url)["changes"][0]
    assert current["status"] == "PENDING" and current["response"] == internal
    assert nurse.get(changes)["items"][0]["response"] == internal
    for response in (
        patient.get(changes),
        patient.get(url),
        patient.get("/notifications"),
    ):
        assert internal not in str(response)
    assert patient.get(url)["changes"][0]["response"] == ""
    nurse.post(path + "/approve", version(current, comment="已协调新时间"))
    assert patient.get(url)["changes"][0]["response"] == "已协调新时间"


def test_outside_change_and_republication(doctor, bound, nurse):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    r = p.get(url)
    p.post(url + "/acknowledgements", version(r, publicationId=r["published"]["id"]))
    previous = doctor.get(url)
    a = book(nurse, task)
    c = p.post(
        "/reschedule-requests",
        version(
            a,
            appointmentId=a["id"],
            desiredDate="2026-10-10",
            reason="时间冲突",
            notes="",
        ),
    )
    path = "/reschedule-requests/" + c["id"]
    nurse.post(path + "/approve", version(c, comment="越权"), status=403)
    assert p.get(url)["appointments"][0]["date"] == "2026-09-10"
    c = nurse.post(path + "/coordinate", version(c, comment="内部意见交主管医生"))
    assert "内部意见" not in str(p.get(url))
    doctor.post(path + "/approve", version(c, comment="与外院核实并同意改期"))
    p.get(url, status=403)
    changed = doctor.get(url)
    assert changed["sequence"] == previous["sequence"]
    assert changed["task"]["id"] == r["task"]["id"]
    assert (
        len(changed["plans"]) == 2 and changed["plan"]["id"] != previous["plan"]["id"]
    )
    assert changed["plan"]["sourceVersionId"] == previous["plan"]["sourceVersionId"]
    doctor.post(url + "/publications", version(changed))
    new = p.get(url)
    assert len(new["plans"]) == 1 and not new["published"]["receivedAt"]
    assert new["appointments"][0]["date"] == "2026-10-10"
    p.post(
        url + "/acknowledgements",
        version(new, publicationId=r["published"]["id"]),
        status=409,
    )
    p.post(
        url + "/acknowledgements", version(new, publicationId=new["published"]["id"])
    )
    with Session(engine()) as db:
        assert len(list(db.scalars(select(Receipt)))) == 2


def test_explicit_disposition_on_cancellation(doctor, nurse, bound, api, database):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    a = book(nurse, task)
    f = p.post("/feedback", {"taskId": nurse.get(task)["id"], "content": "办理中"})
    edit = p.post(
        "/reschedule-requests",
        version(
            a, appointmentId=a["id"], desiredDate="2026-09-14", reason="冲突", notes=""
        ),
    )
    doctor.post(
        url + "/supplement-requests",
        version(doctor.get(url), reason="需提交文字原件", reportVersionId=None),
    )
    t = nurse.get(task)
    other = api.login("nurseb", database)
    h = nurse.post(
        "/handover-requests",
        version(
            t,
            taskId=t["id"],
            toId=other.get("/auth/me")["id"],
            reason="转班",
            done="已联系",
            remaining="办理补证",
        ),
    )
    current = doctor.get(url)
    doctor.post(url + "/cancellation", version(current, reason="缺处置"), status=422)
    assert p.get(url)["task"]["status"] == "IN_PROGRESS"
    doctor.post(
        url + "/cancellation",
        version(
            current,
            reason="内部原因",
            feedback="患者反馈已答复",
            booking="已通知患者联系外院",
            handover="无需继续交接",
            materials="停止收集本轮材料",
        ),
    )
    p.get(url, status=403)
    nurse.get(task, status=403)
    other.post("/handover-requests/" + h["id"] + "/accept", version(h), status=409)
    announcements = p.get("/notifications")["items"]
    assert "外部预约" in str(announcements) and "内部原因" not in str(announcements)
    assert "患者反馈已答复" in str(announcements)
    with Session(engine()) as db:
        assert db.get(Appointment, a["id"]).status == "BOOKED"
        assert "待核实" in db.get(Appointment, a["id"]).reason
        assert db.get(Activity, f["id"]).status == "REPLIED"
        assert db.get(Reschedule, edit["id"]).status == "CANCELLED"
        assert db.get(Handover, h["id"]).status == "CANCELLED"
        assert (
            db.scalar(select(Activity).where(Activity.kind == "SUPPLEMENT")).status
            == "SUPERSEDED"
        )
        decision = db.scalar(select(Decision).where(Decision.decision == "CANCEL_PLAN"))
        assert decision.snapshot["disposition"]["materials"] == "停止收集本轮材料"


def test_month_precision_and_invalid_period(doctor, bound):
    assert bounds({"precision": "MONTH", "month": "2028-02"}) == (
        date(2028, 2, 1),
        date(2028, 2, 29),
    )
    from .test_plans import plan
    from .test_records import target

    pid, _ = bound
    t = target(doctor, pid)
    b = plan(pid, t["id"])
    b["period"]["month"] = "0000-01"
    doctor.post("/followup-plans", {"plan": b}, status=422)
    assert not doctor.get("/rounds")["total"]


def test_reminders_belong_to_published_version(doctor, bound, nurse):
    pid, p = bound
    url, path = setup(doctor, pid, nurse, publish=False)
    message = "请按虚构预约时段到场"

    def send(status):
        task = nurse.get(path)
        nurse.post(
            "/contacts",
            version(task, taskId=task["id"], kind="REMINDER", content=message),
            status=status,
        )

    send(409)
    assert not p.get("/notifications")["total"]
    doctor.post(url + "/publications", version(doctor.get(url)))
    send(200)
    notice = next(
        n for n in p.get("/notifications")["items"] if n["content"] == message
    )
    doctor.post(url + "/withdraw", version(doctor.get(url), reason="撤回该版本"))
    p.post("/notifications/" + notice["id"] + "/read", version(notice), status=403)
    doctor.post(url + "/publications", version(doctor.get(url)))
    assert message not in str(p.get("/notifications"))
    assert message in str(nurse.get("/contacts"))


def test_settings_distinguish_reminders_and_responsibility(doctor, bound, nurse, admin):
    pid, p = bound
    old = admin.get("/settings")
    keys = [
        "hospital",
        "contact",
        "sessionMinutes",
        "reminderDays",
        "aiEnabled",
        "maxFileMB",
        "model",
    ]
    admin.request(
        "PATCH",
        "/settings",
        version(old, notifications=False, **{k: old[k] for k in keys}),
    )
    _url, path = setup(doctor, pid, nurse)
    t = nurse.get(path)
    assert "任务待签收" in str(nurse.get("/notifications"))
    assert "新安排待确认" in str(p.get("/notifications"))
    p.post("/feedback", {"taskId": t["id"], "content": "科室工作提醒关闭后仍有待办"})
    assert "患者反馈待办理" not in str(nurse.get("/notifications"))
    assert any(a["kind"] == "待回复" for a in nurse.get("/dashboard")["todos"])
    assert any(a["kind"] == "逾期跟进" for a in nurse.get("/dashboard")["todos"])
    assert len(doctor.get("/dashboard")["trend"]) == 6
