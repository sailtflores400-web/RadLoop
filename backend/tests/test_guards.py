"""T4 access must also hold for fresh sessions, retries, malformed and bulk commands."""

import secrets
from datetime import UTC

from sqlalchemy import event

from backend.db import engine

from .conftest import Client
from .test_access import account
from .test_inference import record
from .test_plans import plan, setup, version
from .test_records import sign, target


def test_patient_self_revocation_hides_bound_record(doctor, nurse, admin, api, bound):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    old = p.get(url)
    ack = version(old, publicationId=old["published"]["id"])
    key = secrets.token_hex(16)
    p.post(url + "/acknowledgements", ack, key=key)
    phone = p.get("/auth/me")["phone"]
    role = next(item for item in admin.get("/permissions") if item["role"] == "PATIENT")
    rights = [g for g in role["permissions"] if g != "patient.self"]
    admin.request(
        "PATCH",
        "/permissions/PATIENT",
        version(role, permissions=rights, scope=role["scope"]),
    )
    p.get(url, status=401)
    code = api.post("/auth/codes", {"phone": phone})["demoCode"]
    user = Client(
        api.api,
        api.post("/auth/login", {"method": "SMS", "phone": phone, "code": code})[
            "token"
        ],
    )
    assert pid not in str(user.get("/dashboard"))
    assert not user.get("/auth/me")["patientId"]
    user.get(url, status=403)
    user.post(url + "/acknowledgements", ack, key=key, status=403)
    assert doctor.get(url)["published"]["receivedAt"] and nurse.get(task)["ownerId"]


def test_losing_feedback_authority_requires_real_successor(
    doctor, nurse, admin, api, bound, database
):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    f = p.post("/feedback", {"taskId": nurse.get(task)["id"], "content": "虚构反馈"})
    nurse.post("/feedback/" + f["id"] + "/escalate", version(f, comment="请主管确认"))
    user = account(admin, "doc")
    admin.post(
        "/users/" + user["id"] + "/permissions",
        version(user, grants=[], denials=["feedback.manage"], managedDepartments=[]),
    )
    doctor.get(url, status=401)
    docb = api.login("docb", database)
    (waiting,) = docb.get("/coordination")
    assert waiting["id"] == pid and "虚构反馈" not in str(waiting)
    docb.post(
        "/coordination/" + pid + "/assign",
        version(waiting, doctorId=docb.get("/auth/me")["id"], reason="承接反馈"),
    )
    (feedback,) = docb.get("/feedback")["items"]
    docb.post("/feedback/" + f["id"] + "/replies", version(feedback, content="已核实"))
    assert "已核实" in str(p.get("/feedback"))


def test_accepted_task_replay_after_cancellation(doctor, nurse, bound):
    pid, _ = bound
    url, path = setup(doctor, pid, nurse, accept=False)
    (pending,) = nurse.get("/assignment-inbox")
    key = secrets.token_hex(16)
    accepted = nurse.post(path + "/accept", version(pending), key=key)
    assert nurse.post(path + "/accept", version(pending), key=key) == accepted
    doctor.post(
        url + "/cancellation",
        version(
            doctor.get(url),
            reason="调整",
            booking="无",
            feedback="无",
            materials="无",
            handover="无",
        ),
    )
    nurse.post(path + "/accept", version(pending), key=key, status=403)
    assert doctor.get(url)["status"] == "CANCELLED"


def test_invalid_nested_fields_are_client_errors(doctor, bound):
    pid, p = bound
    t = target(doctor, pid)
    for raw in ["   ", "非法\x00内容"]:
        requested = plan(pid, t["id"])
        requested["requirements"] = raw
        doctor.post("/followup-plans", {"plan": requested}, status=422)
    doctor.get("/rounds", body={"page": "²"}, status=422)
    assert doctor.get("/rounds")["total"] == 0 and not p.get("/rounds")["items"]


def reads_during_scan(doc, pid):
    counter = []

    def capture(conn, cursor, statement, params, context, executemany):
        if statement.lstrip().startswith("SELECT"):
            counter.append(statement.splitlines()[0].split(" ")[1])

    event.listen(engine(), "before_cursor_execute", capture)
    try:
        scan = doc.post("/audit-jobs", {"scope": "PATIENT", "patientId": pid})
    finally:
        event.remove(engine(), "before_cursor_execute", capture)
    return counter, len(scan["jobIds"])


def test_rescan_has_bounded_read_count(ai):
    pid, t = record(ai)
    sign(ai, pid, t["id"])
    first, count = reads_during_scan(ai, pid)
    assert count == 1
    for _ in range(12):
        sign(ai, pid, t["id"])
    repeated, count = reads_during_scan(ai, pid)
    print(f"SELECT count (1 / 13 reports): {len(first)} / {len(repeated)}")
    assert count == 13
    assert len(repeated) <= len(first) + 2, (len(first), len(repeated))


def test_patient_losing_followup_cannot_read_related_data(
    doctor, nurse, api, admin, bound
):
    from .test_manual import submit

    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    nurse.post(
        "/appointments",
        version(
            nurse.get(task),
            taskId=nurse.get(task)["id"],
            date="2026-09-10",
            slot="09:30",
            hospital="虚构院外",
        ),
    )
    (ap,) = p.get("/appointments")["items"]
    change = p.post(
        "/reschedule-requests",
        version(
            ap,
            appointmentId=ap["id"],
            desiredDate="2026-09-12",
            reason="只对本轮可见",
            notes="",
        ),
    )
    nurse.post(
        "/reschedule-requests/" + change["id"] + "/approve",
        version(change, comment="核实改期"),
    )
    doc = submit(p, url, "右肺上叶结节本次未评价。")
    fid = p.get(doc)["current"]["fileIds"][0]
    phone = p.get("/auth/me")["phone"]
    role = next(r for r in admin.get("/permissions") if r["role"] == "PATIENT")
    admin.request(
        "PATCH",
        "/permissions/PATIENT",
        version(
            role,
            permissions=[g for g in role["permissions"] if g != "followup.read"],
            scope=role["scope"],
        ),
    )
    p.get(url, status=401)
    code = api.post("/auth/codes", {"phone": phone})["demoCode"]
    user = Client(
        api.api,
        api.post("/auth/login", {"method": "SMS", "phone": phone, "code": code})[
            "token"
        ],
    )
    assert user.get("/auth/me")["patientId"] == pid
    user.get(url, status=403)
    assert not user.get("/dashboard")["appointments"]
    assert not user.get("/appointments")["items"]
    assert not user.get("/reschedule-requests")["items"]
    assert not user.get("/reports")["items"]
    user.get(doc, status=403)
    user.get("/files/" + fid, status=403)
    assert url.split("/")[-1] not in str(user.get("/notifications"))
    assert doctor.get(url)["appointments"][0]["date"] == "2026-09-12"
    assert nurse.get(doc)["current"]["fileIds"] == [fid]


def test_calendar_day_filters_use_local_calendar():
    from datetime import date, datetime

    from backend.services.query import match

    local_day = {"from": "2026-10-01", "to": "2026-10-01"}
    assert match(local_day, when=date(2026, 10, 1))
    assert match(local_day, when=datetime(2026, 9, 30, 16, tzinfo=UTC))
    assert not match(local_day, when=datetime(2026, 10, 1, 16, tzinfo=UTC))
