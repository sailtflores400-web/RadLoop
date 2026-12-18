"""T2/T5 — each CSV row has its own savepoint, authorization and source."""

import json

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import Examination, Report
from backend.models.execution import Ledger, Task
from backend.models.work import Job

from .conftest import get_record, person
from .test_inference import sample
from .test_plans import plan, version
from .test_records import target


def batch(source, *rows):
    return {"fileName": "虚构附件名.csv", "source": source, "rows": list(rows)}


def test_partial_import_and_authorization(api, ai, database, admin):
    contact = person()
    pid = get_record(ai, contact)["id"]
    other = person()
    get_record(api.login("docb", database), other)
    d = sample("schedule")["documents"][0]
    row = {
        "number": contact["number"],
        "code": "R1",
        "date": d["date"],
        "exam": "胸部 CT",
        "content": d["text"],
        "hospital": "虚构医院",
        "signedAt": "2026-01-10T11:00:00+08:00",
    }
    data = batch(
        "REPORT",
        row,
        dict(row, number=other["number"]),
        row,
        dict(row, code="R3", date="无效"),
    )
    admin.post("/imports", data, status=403)
    a = ai.post("/imports", data)
    saved = next(x for x in ai.get("/imports")["items"] if x["id"] == a["id"])
    assert (
        saved["count"] == 4
        and len(saved["errors"]) == 3
        and saved["status"] == "PARTIAL_FAILED"
    )
    view = json.dumps(admin.get("/imports"), ensure_ascii=False)
    assert all(
        secret not in view
        for secret in (contact["number"], d["text"], data["fileName"], other["number"])
    )
    retry = "/imports/" + a["id"] + "/retry"
    admin.post(retry, version(a), status=403)
    api.login("docb", database).post(retry, version(a), status=403)
    ai.post(retry, version(a))
    ai.post(retry, version(a), status=409)
    ai.post("/imports", batch("REPORT", row))
    with Session(engine()) as db:
        for model in (Report, Examination, Job):
            assert (
                db.scalar(
                    select(func.count())
                    .select_from(model)
                    .where(model.patient_id == pid)
                )
                == 1
            )


def test_import_existing_booking_and_task(doctor):
    contact = person()
    pid = get_record(doctor, contact)["id"]
    t = target(doctor, pid)
    r = doctor.post("/followup-plans", {"plan": plan(pid, t["id"])})
    fields = {"number": contact["number"], "roundId": r["id"]}
    ap = batch(
        "APPOINTMENT", dict(**fields, date="2026-09-12", slot="上午", hospital="虚构院")
    )
    for data in [ap, batch("LEDGER", fields), batch("LEDGER", fields)]:
        doctor.post("/imports", data)
    current = doctor.get("/rounds/" + r["id"])
    assert current["task"]["appointment"]["date"] == "2026-09-12"
    with Session(engine()) as db:
        assert (
            db.scalar(
                select(func.count()).select_from(Task).where(Task.round_id == r["id"])
            )
            == 1
        )
        assert not db.scalar(select(Ledger).where(Ledger.target_id == t["id"]))


def test_import_uses_explicit_identifiers_before_any_plan(ai):
    from .test_inference import calls, drain, findings, ledger, record

    pid, t = record(ai)
    ledger(ai, t)
    (row,) = ai.get("/followup-targets", body={"patientId": pid})["items"]
    patient = ai.get("/patients/" + pid)
    base = {
        "number": patient["number"],
        "targetIdentifier": row["identifier"],
        "exam": "胸部 CT",
        "hospital": "虚构检查中心",
    }
    original, formal = sample("formal")["documents"]
    a = ai.post(
        "/imports",
        batch("APPOINTMENT", dict(base, code="B1", date="2026-09-10", slot="上午")),
    )
    assert ai.get("/imports")["items"][0]["id"] == a["id"]
    (booking,) = ai.get("/appointments")["items"]
    assert not booking["roundId"] and booking["targetId"] == t["id"]
    r1 = dict(
        base,
        code="R1",
        date=original["date"],
        signedAt=original["date"] + "T10:00:00+08:00",
        content=original["text"],
    )
    ai.post("/imports", batch("REPORT", r1))
    m1 = dict(
        base,
        code="M1",
        date=formal["date"],
        signedAt=formal["date"] + "T10:00:00+08:00",
        content=formal["text"],
        confirmed="true",
        parentCode="R1",
        parentVersion="1",
    )
    ai.post(
        "/imports",
        batch(
            "CONSULT", dict(m1, parentVersion="2"), dict(m1, parentCode="其他来源"), m1
        ),
    )
    result = ai.get("/imports")["items"][0]
    assert result["status"] == "PARTIAL_FAILED" and len(result["errors"]) == 2
    assert ai.get("/rounds")["total"] == 0
    drain()
    (issue,) = findings(ai, pid)
    assert (
        issue["kind"] == "MISSING"
        and len(issue["versionIds"]) == 2
        and "9 月" in issue["summary"]
    )
    detail = ai.get("/audit-findings/" + issue["id"])
    assert detail["appointments"][0]["id"] == booking["id"]
    assert len(detail["evidence"]) == 2 and calls(pid) == 2
    ai.post("/imports", batch("REPORT", r1))
    drain()
    assert calls(pid) == 2 and findings(ai, pid) == [issue]


def test_import_rejects_cross_patient_and_inconsistent_target(doctor):
    from .test_inference import record

    pid, t = record(doctor)
    _, _ = record(doctor)
    things = doctor.get("/followup-targets")["items"]
    other = next(v for v in things if v["id"] != t["id"])
    r = doctor.post("/followup-plans", {"plan": plan(pid, t["id"])})
    data = {
        "number": doctor.get("/patients/" + pid)["number"],
        "roundId": r["id"],
        "targetIdentifier": other["identifier"],
        "code": "B1",
        "exam": "胸部 CT",
        "date": "2026-09-10",
        "hospital": "虚构检查中心",
        "slot": "上午",
    }
    doctor.post(
        "/imports",
        batch(
            "APPOINTMENT",
            data,
            dict(data, roundId=""),
            dict(data, targetIdentifier="", exam="其他检查"),
        ),
    )
    result = doctor.get("/imports")["items"][0]
    assert result["status"] == "FAILED" and len(result["errors"]) == 3
    assert not doctor.get("/appointments")["items"]


def test_import_unsigned_report_never_proves_due_date(ai):
    from .test_inference import drain, findings, ledger, record

    pid, t = record(ai)
    ledger(ai, t)
    item = ai.get("/followup-targets")["items"][0]
    original = sample("schedule")["documents"][0]
    row = {
        "number": ai.get("/patients/" + pid)["number"],
        "targetIdentifier": item["identifier"],
        "exam": "胸部 CT",
        "hospital": "虚构检查中心",
        "code": "R1",
        "date": original["date"],
        "content": original["text"],
    }
    ai.post("/imports", batch("REPORT", row))
    drain()
    (issue,) = findings(ai, pid)
    assert issue["kind"] == "DATA_GAP" and "签发" in issue["summary"]
