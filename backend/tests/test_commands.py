"""Successful writes behind detail menus, modal dialogs and coordinator screens."""

import secrets

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import Case, Decision

from .conftest import Client, person
from .test_access import employee
from .test_followup import scenario
from .test_inference import add_report, book, drain, findings, record
from .test_manual import submit
from .test_plans import setup, version
from .test_records import file, sign, target


def test_profile_switch_reset_and_department(api, admin, bound):
    new = employee(admin, api)
    me = new.get("/auth/me")
    phone = person()["phone"]
    new.request("PATCH", "/users/me", version(me, phone=phone))
    new.post("/auth/switch-role", {"role": "ADMIN"}, status=403)
    assert new.get("/auth/me")["phone"] == phone
    path = "/users/" + me["id"]
    u = admin.get(path)
    dept = u["departmentId"]
    updated = admin.request(
        "PATCH",
        path,
        version(
            u,
            phone=phone,
            name="虚构双岗",
            roles=["DOCTOR", "NURSE"],
            departmentId=dept,
        ),
    )
    new.get("/auth/me", status=401)
    temp = secrets.token_urlsafe(16)
    admin.post(path + "/reset-password", version(updated, password=temp))
    first = api.login(u["account"], temp)
    first.post("/auth/switch-role", {"role": "NURSE"}, status=403)
    first.post(
        "/auth/change-password",
        version(
            first.get("/auth/me"),
            currentPassword=temp,
            newPassword=secrets.token_urlsafe(16),
        ),
    )
    # A double listing confers only the coverage of the active role. Neither
    # assignment makes this account responsible for another doctor's chart.
    pid, _ = bound
    url = "/departments/" + dept
    d = next(d for d in admin.get("/departments")["items"] if d["id"] == dept)
    admin.request(
        "PATCH",
        url,
        version(
            d,
            **{k: d[k] for k in ("name", "code", "parentId")},
            managerIds=[*d["managerIds"], u["id"]],
            dutyIds=[*d["dutyIds"], u["id"]],
        ),
    )
    manager = first.get("/auth/me")
    assert manager["managedDepartments"] == [dept] and not manager["dutyDepartments"]
    first.get("/patients/" + pid, status=403)
    switched = Client(
        api.api, first.post("/auth/switch-role", {"role": "NURSE"})["token"]
    )
    first.get("/auth/me", status=401)
    nurse = switched.get("/auth/me")
    assert nurse["role"] == "NURSE"
    assert nurse["dutyDepartments"] == [dept] and not nurse["managedDepartments"]
    switched.get("/patients/" + pid, status=403)
    d = next(d for d in admin.get("/departments")["items"] if d["id"] == dept)
    members = admin.get(url + "/members")
    assert any(
        member["id"] == u["id"] and member["name"] == "虚构双岗" for member in members
    )
    change = version(
        d,
        name="虚构核查科",
        **{k: d[k] for k in ("code", "parentId", "managerIds", "dutyIds")},
    )
    admin.request("PATCH", url, change)
    assert switched.get("/auth/me")["departmentName"] == change["name"]
    admin.request("PATCH", url, change, status=409)


def test_draft_edit_void_and_one_step_publication(doctor, bound):
    pid, p = bound
    t = target(doctor, pid)
    d = sign(doctor, pid, t["id"])
    versions = "/documents/" + d["id"] + "/versions"
    (v,) = doctor.get(versions)
    p.get(versions, status=403)
    unused = file(doctor)
    fpath = "/files/" + unused
    doctor.request("DELETE", fpath, version(doctor.get(fpath)["file"]))
    doctor.get(fpath, status=404)
    b = {
        "patientId": pid,
        "exam": "胸部 CT",
        "examDate": "2026-01-10",
        "department": "虚构科室",
        "reportIds": [d["id"]],
        "reportVersionIds": [v["id"]],
        "fileIds": [],
        "content": "草稿",
        "opinion": "未核实",
        "targetId": t["id"],
        "targetLabel": "右肺上叶结节",
        "period": None,
        "requirements": "",
    }
    c = doctor.post("/case-sheets", b)
    path = "/case-sheets/" + c["id"]
    b.update(content="核实后公布", opinion="已核实")
    rev = doctor.request("PATCH", path, version(c, **b))
    doctor.request("DELETE", path, version(c), status=409)
    doctor.request("DELETE", path, version(rev))
    p.get(path, status=403)
    with Session(engine()) as db:
        assert db.get(Case, c["id"]).status == "VOIDED"
    draft = doctor.post("/case-sheets", b)
    pub = doctor.post(
        "/case-sheets/publications", version(draft, caseId=draft["id"], draft=b)
    )
    url = "/case-sheets/" + pub["id"]
    assert "核实后公布" in str(p.get(url))
    assert len(doctor.get(url + "/versions")) == 2
    doctor.request("DELETE", url, version(pub), status=409)


def test_duty_history_notices_and_supplement(doctor, nurse, bound, api, database):
    pid, p = bound
    url, task = setup(doctor, pid, nurse, accept=False)
    (pending,) = nurse.get("/assignment-inbox")
    duty = api.login("nurseb", database)
    fresh = duty.post(task + "/duty-reminders", version(pending))
    notice = next(
        n for n in nurse.get("/notifications")["items"] if "值守" in n["title"]
    )
    read = "/notifications/" + notice["id"] + "/read"
    duty.post(read, version(notice), status=403)
    nurse.post(read, version(notice))
    nurse.post("/notifications/read-all")
    assert all(n["readAt"] for n in nurse.get("/notifications")["items"])
    nurse.post(task + "/accept", version(fresh))
    history = "/patients/" + pid + "/responsibilities"
    assert {x["role"] for x in doctor.get(history)} == {"DOCTOR", "NURSE"}
    duty.get(history, status=403)
    doc = submit(p, url, "虚构院外材料缺第二页")
    nurse.post(doc + "/supplement-requests", version(nurse.get(doc), reason="缺第二页"))
    (request,) = p.get(url)["requests"]
    assert request["status"] == "OPEN" and request["reason"] == "缺第二页"
    assert nurse.get(task)["status"] == "IN_PROGRESS"
    assert doctor.get(doc)["status"] == "NEEDS_SUPPLEMENT"


def test_owner_matches_exactly_one_late_booking_and_handles_change(
    doctor, nurse, bound, api, database
):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    t = doctor.get(url)["target"]
    unrelated = book(doctor, pid, target(doctor, pid, "左肺下叶结节"), "unrelated")
    a = book(doctor, pid, t)
    assert "matchedBooking" not in p.get(url) and not p.get(url)["appointments"]
    other = api.login("nurseb", database)
    other.get(url, status=403)
    detail = nurse.get(url)
    assert detail["matchedBooking"]["id"] == a["id"] and unrelated["id"] not in str(
        detail
    )
    link = "/appointments/" + a["id"] + "/link"
    body = version(a, taskId=nurse.get(task)["id"])
    other.post(link, body, status=403)
    linked = nurse.post(link, body)
    assert nurse.get(task)["appointmentId"] == a["id"]
    assert "matchedBooking" not in nurse.get(url)
    for action in ("cancel", "reject"):
        data = version(
            linked,
            appointmentId=a["id"],
            desiredDate="2026-09-15",
            reason="临时冲突",
            notes="",
        )
        c = p.post("/reschedule-requests", data)
        path = "/reschedule-requests/" + c["id"] + "/" + action
        if action == "cancel":
            p.post(path, version(c))
        else:
            nurse.post(path, version(c, comment="已核实无空位"))
        assert p.get(url)["appointments"][0]["date"] == "2026-09-10"
    assert {c["status"] for c in p.get(url)["changes"]} == {"CANCELLED", "REJECTED"}


def test_gap_resolved_and_next_corrected_before_dismissal(ai, api, database):
    pid, t = record(ai)
    add_report(ai, pid, t)
    drain()
    (gap,) = findings(ai, pid)
    assert gap["kind"] == "DATA_GAP"
    ai.post(
        "/audit-findings/" + gap["id"] + "/confirm",
        version(gap, comment="已人工复核资料来源"),
    )
    assert not findings(ai, pid)
    patient, _, url, _, _, _ = scenario(ai, api, ai.login("nurse", database))
    (issue,) = [f for f in findings(ai, patient) if f["kind"] == "NEXT_ROUND"]
    path = "/audit-findings/" + issue["id"]
    revised = {"precision": "MONTH", "month": "2027-04"}
    change = ai.post(
        path + "/corrections", version(issue, period=revised, comment="复核后改为四月")
    )
    assert ai.get(path)["recommendation"]["period"] == revised
    ai.post(path + "/dismiss", version(issue, reason="旧窗口"), status=409)
    ai.post(path + "/dismiss", version(change, reason="进一步复核后不采纳"))
    assert not any(f["kind"] == "NEXT_ROUND" for f in findings(ai, patient))
    assert ai.get(url)["task"]["status"] == "PENDING_REVIEW"
    with Session(engine()) as db:
        correction = db.scalar(
            select(Decision).where(Decision.decision == "CORRECTRECOMMENDATION")
        )
        assert correction.snapshot["corrected"] == revised
        assert correction.snapshot["period"]["month"] == "2027-03"


def test_ambiguous_booking_stays_with_doctor(doctor, nurse, bound):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    t = doctor.get(url)["target"]
    a = book(doctor, pid, t, code="A")
    b = book(doctor, pid, t, code="B")
    tid = nurse.get(task)["id"]
    assert a["id"] not in str(nurse.get(url)) and b["id"] not in str(nurse.get(url))
    include = {"includeBookingChoices": "1"}
    assert "bookingChoices" not in doctor.get(url)
    assert {x["id"] for x in doctor.get(url, body=include)["bookingChoices"]} == {
        a["id"],
        b["id"],
    }
    for user in (nurse, p):
        assert user.get(url, body=include, status=403)["code"] == "FORBIDDEN"
    nurse.post("/appointments/" + a["id"] + "/link", version(a, taskId=tid), status=422)
    assert not p.get(url)["appointments"]
    doctor.post(
        url + "/appointment-selection",
        version(doctor.get(url), appointmentId=b["id"], reason="与外院核实"),
    )
    assert nurse.get(task)["appointmentId"] == b["id"]
    assert not doctor.get(url, body=include)["bookingChoices"]


def test_booking_choices_are_matched_before_paging(doctor, api, database):
    from .test_imports import batch
    from .test_plans import plan, register

    pid, t = record(doctor)
    first = book(doctor, pid, t, code="first")
    second = doctor.post(
        "/appointments/external",
        {
            "patientId": pid,
            "targetId": t["id"],
            "code": "second",
            "exam": "胸部　CT",
            "date": "2026-09-11",
            "slot": "上午",
            "hospital": "虚构医院",
        },
    )
    # Two true matches precede an entire page of other examination protocols.
    number = doctor.get("/patients/" + pid)["number"]
    identifier = doctor.get("/followup-targets")["items"][0]["identifier"]
    newer = [
        {
            "number": number,
            "targetIdentifier": identifier,
            "code": f"other-{i}",
            "exam": "低剂量胸部 CT",
            "date": "2026-09-10",
            "slot": "上午",
            "hospital": "虚构医院",
        }
        for i in range(200)
    ]
    doctor.post("/imports", batch("APPOINTMENT", *newer))
    recent = doctor.get("/appointments", body={"status": "BOOKED", "pageSize": 200})
    assert recent["total"] == 202
    assert all(x["exam"] == "低剂量胸部 CT" for x in recent["items"])
    r = doctor.post("/followup-plans", {"plan": plan(pid, t["id"])})
    url = "/rounds/" + r["id"]
    assert register(doctor, doctor.get(url), status=409)["code"] == "AMBIGUOUS_BOOKING"
    include = {"includeBookingChoices": "1"}
    other = api.login("docb", database)
    assert other.get(url, body=include, status=403)["code"] == "FORBIDDEN"
    details = doctor.get(url, body=include)
    choices = details["bookingChoices"]
    assert [x["id"] for x in choices] == [second["id"], first["id"]]
    assert all(set(x) == {"id", "hospital", "date", "slot"} for x in choices)
    select_url = url + "/appointment-selection"
    refused = doctor.post(
        select_url,
        version(details, appointmentId=recent["items"][0]["id"], reason="项目不符"),
        status=422,
    )
    assert refused["code"] == "INVALID_INPUT"
    assert not doctor.get(url)["task"] and not doctor.get(url)["appointments"]
    doctor.post(
        select_url, version(details, appointmentId=second["id"], reason="人工核实")
    )
    assert not doctor.get(url, body=include)["bookingChoices"]
    register(doctor, doctor.get(url))
    assert doctor.get(url)["task"]["appointmentId"] == second["id"]


def test_no_booking_after_exam(doctor, nurse, bound):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    nurse.post(
        task + "/examination",
        version(nurse.get(task), hospital="虚构检查中心", date="2026-09-10"),
    )
    ap = book(doctor, pid, doctor.get(url)["target"])
    assert ap["id"] not in str(nurse.get(url))
    assert not doctor.get(url, body={"includeBookingChoices": "1"})["bookingChoices"]
    nurse.post(
        "/appointments/" + ap["id"] + "/link",
        version(ap, taskId=nurse.get(task)["id"]),
        status=409,
    )
    assert not p.get(url)["appointments"] and p.get(url)["examinedAt"] == "2026-09-10"
