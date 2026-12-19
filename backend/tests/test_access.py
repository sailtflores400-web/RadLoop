"""T4. Read wire responses as well as the durable responsibility intervals."""

import json
import secrets
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.base import now
from backend.models.clinical import Decision
from backend.models.execution import Responsibility, Task
from backend.models.identity import Audit

from .conftest import Client, get_record, person
from .test_manual import submit
from .test_plans import plan, setup, version
from .test_records import target


def account(admin, name):
    return next(row for row in admin.get("/users")["items"] if row["account"] == name)


def toggle(admin, name, enabled, **kwargs):
    saved = account(admin, name)
    return admin.post(
        "/users/" + saved["id"] + "/activation",
        version(saved, enabled=enabled),
        **kwargs,
    )


def employee(admin, api, role="DOCTOR", dept=None):
    dept = dept or account(admin, "doc")["departmentId"]
    name = "employee_" + secrets.token_hex(6)
    initial = secrets.token_urlsafe(16)
    admin.post(
        "/users",
        {
            "departmentId": dept,
            "name": "虚构非协调人",
            "account": name,
            "phone": None,
            "roles": [role],
            "password": initial,
        },
    )
    client = api.login(name, initial)
    me = client.get("/auth/me")
    assert me["forceChange"]
    client.get("/dashboard", status=403)
    secret = secrets.token_urlsafe(16)
    client.post(
        "/auth/change-password",
        version(me, currentPassword=initial, newPassword=secret),
    )
    return client


def test_binding_expiry_and_return(doctor, api, monkeypatch):
    data = person()
    r = get_record(doctor, data)
    user = api.patient(data["name"], data["phone"])
    path = "/patients/" + r["id"]
    expired = doctor.post(path + "/binding-tickets", version(r))
    payload = {"name": data["name"], "number": data["number"], "code": expired["code"]}
    with monkeypatch.context() as mock:
        mock.setattr("backend.services.auth.now", lambda: now() + timedelta(minutes=11))
        user.post("/patient-bindings", payload, status=422)
    fresh = doctor.post(path + "/binding-tickets", version(expired))
    user.post("/patient-bindings", payload, status=422)
    user.post("/patient-bindings", dict(payload, code=fresh["code"]))
    user.post("/auth/logout")
    phone = data["phone"]
    code = api.post("/auth/codes", {"phone": phone})["demoCode"]
    returning = Client(
        api.api,
        api.post("/auth/login", {"method": "SMS", "phone": phone, "code": code})[
            "token"
        ],
    )
    assert returning.get("/auth/me")["patientId"] == r["id"]
    returning.post(
        "/patient-bindings/unbind",
        version(returning.get("/auth/me"), reason="本人申请"),
    )
    returning.get(path, status=401)


def test_tenant_responses_and_handover_replay(
    api, doctor, nurse, admin, bound, database
):
    second = api.login("nurseb", database)
    docb = api.login("docb", database)
    pid, patient = bound
    other = person()
    other["name"] = "虚构另一人"
    patient2 = api.patient(other["name"], other["phone"])
    from .conftest import bind_patient

    r2 = get_record(docb, other)
    bind_patient(docb, patient2, r2, other)
    url, task = setup(doctor, pid, nurse)
    url2, task2 = setup(docb, r2["id"], second)
    material = submit(patient, url, "仅属甲的复查原文")
    d = nurse.get(material)
    attachment = "/files/" + d["current"]["fileIds"][0]
    state = doctor.get(url)
    for client in (second, patient2, docb, admin):
        for path in (
            task,
            url,
            material,
            "/patients/" + pid,
            attachment,
            "/documents/" + d["id"] + "/versions",
        ):
            client.get(path, status=403)
        for path in ["/dashboard"] + (
            [] if client == admin else ["/reports", "/rounds", "/appointments"]
        ):
            result = json.dumps(client.get(path), ensure_ascii=False)
            assert (
                pid not in result
                and "仅属甲" not in result
                and "虚构林女士" not in result
            )
        client.post(
            material + "/checks", version(d, matches=True, comment="非本人"), status=403
        )
    assert doctor.get(url)["version"] == state["version"]
    assert (
        nurse.get(material) == d
        and nurse.get(attachment)["file"]["id"] == d["current"]["fileIds"][0]
    )
    assert [r["id"] for r in docb.get("/dashboard")["rounds"]] == [url2.split("/")[-1]]
    assert [r["id"] for r in nurse.get("/dashboard")["rounds"]] == [url.split("/")[-1]]
    assert len(doctor.get("/patients")["items"]) == 1
    assert patient.get(material)["checkNote"] == ""
    assert not patient.get(url)["reviews"]
    nurse.get(task2, status=403)
    patient.get(url2, status=403)
    tid = d["taskId"]
    key = secrets.token_hex(16)
    note = version(nurse.get(task), taskId=tid, kind="PHONE", content="内部沟通")
    a = nurse.post("/contacts", note, key=key)
    assert nurse.post("/contacts", note, key=key) == a
    nurse.post("/contacts", dict(note, content="不同"), key=key, status=409)

    def request_handover():
        h = nurse.post(
            "/handover-requests",
            version(
                nurse.get(task),
                taskId=tid,
                toId=second.get("/auth/me")["id"],
                reason="虚构林女士",
                done="右肺",
                remaining="仅属甲",
            ),
        )
        assert not any(
            s in str(second.get("/handover-requests"))
            for s in ("虚构林女士", "右肺", "仅属甲")
        )
        second.get(attachment, status=403)
        assert nurse.get(task)["ownerId"] == nurse.get("/auth/me")["id"]
        assert nurse.get(attachment)["file"]["id"] == d["current"]["fileIds"][0]
        return h

    declined = request_handover()
    second.post(
        "/handover-requests/" + declined["id"] + "/reject",
        version(declined, reason="排班未定"),
    )
    assert nurse.get(task)["ownerId"] == nurse.get("/auth/me")["id"]
    second.get(attachment, status=403)
    h = request_handover()
    assert declined["id"] != h["id"]
    second.post("/handover-requests/" + h["id"] + "/accept", version(h))
    nurse.post("/contacts", note, key=key, status=403)
    nurse.post("/contacts", note, status=403)
    nurse.get(material, status=403)
    before = second.get(task)
    nurse.post(
        material + "/checks", version(d, matches=True, comment="已交接"), status=403
    )
    assert second.get(task) == before
    second.post(material + "/checks", version(d, matches=True, comment="新责任人核对"))
    assert second.get(material)["status"] == "VERIFIED"
    nurse.get(attachment, status=403)
    assert second.get(attachment)["file"]["id"] == d["current"]["fileIds"][0]
    logs = json.dumps(
        admin.get("/audit-logs", body={"pageSize": 200}), ensure_ascii=False
    )
    assert not any(s in logs for s in ("虚构林女士", "右肺", "仅属甲", "内部沟通", pid))
    with Session(engine()) as db:
        intervals = list(
            db.scalars(
                select(Responsibility)
                .where(Responsibility.task_id == tid)
                .order_by(Responsibility.valid_from)
            )
        )
        assert len(intervals) == 2 and intervals[0].valid_to == intervals[1].valid_from
        assert intervals[1].valid_to is None
        audit = db.scalar(select(Audit).where(Audit.action == "acceptHandover"))
        assert audit.actor_id == intervals[1].user_id
        assert {c["table"] for c in audit.changes} >= {
            "responsibility",
            "execution_task",
            "handover",
        }


def test_disable_and_repair(api, doctor, nurse, admin, bound, database):
    pid, patient = bound
    docb = api.login("docb", database)
    second = api.login("nurseb", database)
    other = employee(admin, api)
    url, task = setup(doctor, pid, nurse)
    current = nurse.get(task)
    h = nurse.post(
        "/handover-requests",
        version(
            current,
            taskId=current["id"],
            toId=second.get("/auth/me")["id"],
            reason="交班",
            done="已联系",
            remaining="材料",
        ),
    )
    toggle(admin, "nurse", False)
    nurse.get(task, status=401)
    second.post("/handover-requests/" + h["id"] + "/accept", version(h), status=409)
    queue = second.get("/duty-queue")["items"]
    assert (
        len(queue) == 1
        and queue[0]["status"] == "PENDING_ASSIGNMENT"
        and "右肺" not in str(queue)
    )
    toggle(admin, "nurseb", False, status=409)
    assert account(admin, "nurseb")["enabled"]
    toggle(admin, "doc", False)
    doctor.get(url, status=401)
    assert not other.get("/coordination")
    other.get(url, status=403)
    docb.get(url, status=403)
    (row,) = docb.get("/coordination")
    assert set(row) == {"id", "version", "numberSuffix"}
    other.post(
        "/coordination/" + pid + "/assign",
        version(row, doctorId=other.get("/auth/me")["id"], reason="越权"),
        status=403,
    )
    docb.post(
        "/coordination/" + pid + "/assign",
        version(row, doctorId=docb.get("/auth/me")["id"], reason="承接"),
    )
    t = docb.get(task)
    assert not t["ownerId"] and t["status"] == "PENDING_ASSIGNMENT"
    pending = docb.post(
        task + "/assign", version(t, nurseId=second.get("/auth/me")["id"])
    )
    second.post(task + "/accept", version(pending))
    assert patient.get(url)["task"]["status"] == "IN_PROGRESS"
    toggle(admin, "doc", True)
    api.login("doc", database).get(url, status=403)


def test_no_admin_escalation_or_cross_department(api, admin, doctor, nurse, bound):
    me = admin.get("/auth/me")
    admin.post(
        "/users/" + me["id"] + "/permissions",
        version(me, grants=["report.read"], denials=[], managedDepartments=[]),
        status=403,
    )
    admin.request(
        "PATCH",
        "/users/" + me["id"],
        version(
            me,
            roles=["DOCTOR"],
            name=me["name"],
            phone=None,
            departmentId=me["departmentId"],
        ),
        status=403,
    )
    other = admin.post(
        "/departments",
        {
            "name": "虚构其他科",
            "code": "OTHER",
            "parentId": None,
            "dutyIds": [],
            "managerIds": [],
        },
    )
    foreign = employee(admin, api, "NURSE", other["id"])
    pid, _p = bound
    _url, task = setup(doctor, pid, nurse, accept=False)
    t = doctor.get(task)
    doctor.post(
        task + "/assign", version(t, nurseId=foreign.get("/auth/me")["id"]), status=403
    )
    nurse.post(
        task + "/accept",
        dict(version(t), ownerId=nurse.get("/auth/me")["id"]),
        status=422,
    )
    assert not foreign.get("/assignment-inbox")
    assert not foreign.get("/duty-queue")["total"]
    assert nurse.get("/assignment-inbox")[0]["id"] == t["id"]


def test_reassign_only_authorized_coordinator(api, admin, doctor, nurse, database):
    regular = employee(admin, api)
    pid = get_record(regular, person())["id"]
    url, task = setup(regular, pid, nurse, accept=False)
    pending = nurse.get("/assignment-inbox")[0]
    other = api.login("nurseb", database)
    dest = other.get("/auth/me")["id"]
    regular.post(task + "/assign", version(pending, nurseId=dest), status=403)
    nurse.post(task + "/decline", version(pending, reason="转回队列"))
    t = regular.get(task)
    regular.post(task + "/assign", version(t, nurseId=dest), status=403)
    assert not regular.get("/coordination/tasks")
    (queue,) = doctor.get("/coordination/tasks")
    assert "右肺" not in str(queue) and pid not in str(queue)
    doctor.get(url, status=403)
    doctor.post(
        task + "/reassignment", version(queue, nurseId=dest, reason="拒收后重新安排")
    )
    other.post(task + "/accept", version(other.get("/assignment-inbox")[0]))
    assert other.get(url)["task"]["ownerId"] == dest
    assert not doctor.get("/coordination/tasks")


def test_concurrent_registration(doctor, bound):
    pid, _p = bound
    tid = target(doctor, pid)["id"]
    r = doctor.post("/followup-plans", {"plan": plan(pid, tid)})
    r = doctor.get("/rounds/" + r["id"])
    b = version(r, roundId=r["id"], planId=r["plan"]["id"], comment="多人点击")

    def create(i):
        return doctor.api.post(
            "/api/v1/followup-tasks",
            json=b,
            headers={
                "Authorization": "Bearer " + doctor.token,
                "Idempotency-Key": "parallel" + str(i),
            },
        ).status_code

    with ThreadPoolExecutor(3) as pool:
        assert sorted(pool.map(create, range(3))) == [200, 409, 409]
    with Session(engine()) as db:
        assert db.scalar(select(func.count()).select_from(Task)) == 1
        assert (
            db.scalar(
                select(func.count())
                .select_from(Decision)
                .where(Decision.decision == "REGISTER")
            )
            == 1
        )


def test_transfer_invalidates_old_authority_and_pending_ticket(
    doctor, api, database, nurse
):
    other = api.login("docb", database)
    data = person()
    pid = get_record(doctor, data)["id"]
    patient = api.patient(data["name"], data["phone"])
    url, task = setup(doctor, pid, nurse)
    path = "/patients/" + pid
    ticket = doctor.post(path + "/binding-tickets", version(doctor.get(path)))
    operator = other.get("/auth/me")["id"]
    doctor.post(
        path + "/doctor-transfers",
        version(ticket, newDoctorId=operator, reason="交接主管"),
    )
    doctor.get(url, status=403)
    assert not doctor.get("/patients")["total"]
    assert patient.get("/auth/me")["patientId"] is None
    patient.post(
        "/patient-bindings",
        {"name": data["name"], "number": data["number"], "code": ticket["code"]},
        status=422,
    )
    new = other.post(path + "/binding-tickets", version(other.get(path)))
    patient.post(
        "/patient-bindings",
        {"name": data["name"], "number": data["number"], "code": new["code"]},
    )
    assert patient.get(url)["patient"]["doctorId"] == operator
    assert other.get(url)["task"]["id"] == nurse.get(task)["id"]
    with Session(engine()) as db:
        intervals = list(
            db.scalars(
                select(Responsibility)
                .where(Responsibility.role == "DOCTOR")
                .order_by(Responsibility.valid_from)
            )
        )
        assert len(intervals) == 2 and intervals[0].valid_to == intervals[1].valid_from
        assert intervals[1].user_id == operator and intervals[1].valid_to is None
