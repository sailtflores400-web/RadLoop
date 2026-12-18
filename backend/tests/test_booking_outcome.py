"""Closing an internal round cannot silently settle an external hospital booking."""

from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import Decision
from backend.models.identity import Audit

from .test_lifecycle import book
from .test_manual import completion, deliver, submit, verify
from .test_pending import cancel
from .test_plans import setup, version


def queue(doc):
    return [t for t in doc.get("/dashboard")["todos"] if t["kind"] == "预约核实"]


@pytest.mark.parametrize("mode", ["withdraw_cancel", "completed_other_date"])
def test_unresolved_booking_has_restricted_owner(
    doctor, nurse, bound, api, database, admin, mode
):
    pid, p = bound
    url, path = setup(doctor, pid, nurse)
    a = book(nurse, path)
    if mode == "withdraw_cancel":
        doctor.post(url + "/withdraw", version(doctor.get(url), reason="暂缓"))
        cancel(doctor, url)
        assert "随访安排已取消" in str(p.get("/notifications"))
    else:
        line = "右肺上叶结节已评价，稳定。"
        vid = deliver(nurse, url, path, submit(p, url, line))
        verify(doctor, url, vid, line)
        doctor.post(url + "/completion-reviews", completion(doctor.get(url), vid))
        assert p.get(url)["result"]
    closed = doctor.get(url)
    (booking,) = closed["appointments"]
    assert booking["status"] == "BOOKED" and booking["verificationPending"]
    (item,) = queue(doctor)
    assert item["route"] == "/doctor/followups/" + closed["id"]
    other = api.login("docb", database)
    assert not queue(other)
    action = "/appointments/" + a["id"] + "/external-receipts"
    b = version(
        booking,
        roundVersion=closed["version"],
        receiptType="CANCELLATION_NOTICE",
        source="虚构检查中心回函",
        comment="仅作业务核实的内部记录",
    )
    for forbidden in (p, nurse, admin, other):
        forbidden.post(action, b, status=403)
    doctor.post(action, dict(b, roundVersion=closed["version"] + 1), status=409)
    doctor.post(action, dict(b, status="CANCELLED"), status=422)
    assert doctor.get(url)["appointments"] == [booking]

    def record(i):
        return doctor.api.post(
            "/api/v1" + action,
            json=b,
            headers={
                "Authorization": "Bearer " + doctor.token,
                "Idempotency-Key": "receipt-" + str(i),
            },
        ).status_code

    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(record, range(2))) == [200, 409]
    assert not queue(doctor)
    after = doctor.get(url)
    assert after["appointments"][0]["status"] == "CANCELLED"
    assert after["status"] == closed["status"]
    # The task projection embeds the live appointment and round, whose versions do change.
    for field in ("id", "status", "version", "ownerId", "appointmentId", "planId"):
        assert after["task"][field] == closed["task"][field]
    assert "外院已回函确认取消" in str(p.get("/notifications"))
    assert "内部记录" not in str(p.get("/notifications"))
    if mode == "completed_other_date":
        assert "内部记录" not in str(p.get(url))
        assert p.get(url)["result"] == closed["result"]
    with Session(engine()) as db:
        (d,) = db.scalars(select(Decision).where(Decision.decision == "REVIEW_BOOKING"))
        assert (
            d.snapshot["source"] == b["source"]
            and d.snapshot["appointment"]["id"] == a["id"]
        )
        assert db.scalar(
            select(Audit).where(
                Audit.action == "recordBookingReceipt", Audit.category == "CLINICAL"
            )
        )


def test_receipt_with_ongoing_booking_and_no_reactivation(
    doctor, nurse, bound, monkeypatch
):
    pid, p = bound
    url, path = setup(doctor, pid, nurse)
    a = book(nurse, path)
    action = "/appointments/" + a["id"] + "/external-receipts"
    b = version(
        a,
        roundVersion=doctor.get(url)["version"],
        receiptType="RETENTION_NOTICE",
        source="协调回执",
        comment="患者自行保留预约",
    )
    doctor.post(action, b, status=409)
    cancel(doctor, url)
    appointment = doctor.get(url)["appointments"][0]
    b.update(
        roundVersion=doctor.get(url)["version"], expectedVersion=appointment["version"]
    )
    with monkeypatch.context() as patch:
        patch.delenv("RADLOOP_ISOLATED")
        doctor.post(action, b, status=403)
    first = doctor.post(action, b, key="verified-record")
    assert doctor.post(action, b, key="verified-record") == first
    assert doctor.get(url)["appointments"][0]["status"] == "BOOKED"
    assert doctor.get(url)["task"]["status"] == "CANCELLED"
    assert not queue(doctor)
    p.get(url, status=403)


def test_patient_cannot_reschedule_after_exam(doctor, nurse, bound):
    pid, p = bound
    url, path = setup(doctor, pid, nurse)
    a = book(nurse, path)
    nurse.post(
        path + "/examination",
        version(nurse.get(path), date="2026-09-10", hospital="虚构外院"),
    )
    p.post(
        "/reschedule-requests",
        version(
            a,
            appointmentId=a["id"],
            desiredDate="2026-09-12",
            reason="预约冲突",
            notes="",
        ),
        status=409,
    )
    assert not p.get(url)["changes"]
