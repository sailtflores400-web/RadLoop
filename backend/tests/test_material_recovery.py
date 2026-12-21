"""Version-bound resubmission and preservation of formal evidence."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import File, Report, ReportVersion
from backend.models.execution import Activity, Task

from .test_exam_registration import payload
from .test_manual import completion, deliver, submit, verify
from .test_plans import setup, version
from .test_records import file


def test_supplement_cannot_rebind_a_task_with_inconsistent_exam(doctor, nurse, bound):
    pid, p = bound
    url, _ = setup(doctor, pid, nurse)
    doc = submit(p, url, "原检查少一页")
    parent = nurse.get(doc)
    nurse.post(doc + "/supplement-requests", version(parent, reason="补交同次检查"))
    fid = file(p)
    request = payload(
        p.get(url)["task"],
        fid,
        hospital="虚构院外",
        examDate="2026-09-12",
        supplementsVersionId=parent["current"]["id"],
    )
    # Simulate inconsistent historical references in this disposable database.
    with Session(engine()) as db, db.begin():
        other = db.scalar(
            select(Report.examination_id).filter_by(patient_id=pid, kind="ORIGINAL")
        )
        assert other
        db.get(Task, request["taskId"]).examination_id = other
    p.post("/reports", request, status=409)
    with Session(engine()) as db:
        assert db.get(Task, request["taskId"]).examination_id == other
        assert db.get(File, fid).report_id is None
        assert (
            db.scalar(
                select(Activity.status).filter_by(
                    task_id=request["taskId"], kind="SUPPLEMENT"
                )
            )
            == "OPEN"
        )
        assert not db.scalar(
            select(Report.id).filter_by(patient_id=pid, kind="SUPPLEMENT")
        )


def test_concurrent_copies_of_a_returned_report_preserve_the_original(
    doctor, nurse, bound
):
    pid, p = bound
    url, _ = setup(doctor, pid, nurse)
    path = submit(p, url, "原材料缺页")
    parent = nurse.get(path)
    vid = parent["current"]["id"]
    nurse.post(path + "/supplement-requests", version(parent, reason="同次检查请补齐"))
    task = p.get(url)["task"]
    files = [file(p, b"new"), file(p, b"other")]
    start = Barrier(2)

    def send(i):
        body = payload(
            task,
            files[i],
            hospital="虚构院外",
            examDate="2026-09-12",
            supplementsVersionId=vid,
            content="本次检查补齐缺页",
        )
        start.wait(timeout=10)
        return p.api.post(
            "/api/v1/reports",
            json=body,
            headers={
                "Authorization": "Bearer " + p.token,
                "Idempotency-Key": "raceResubmit" + str(i),
            },
        )

    with ThreadPoolExecutor(2) as pool:
        replies = list(pool.map(send, range(2)))
    assert sorted(r.status_code for r in replies) == [200, 409]
    winner = next(i for i, r in enumerate(replies) if r.status_code == 200)
    assert nurse.get(path)["current"] == parent["current"]
    with Session(engine()) as db:
        child = db.scalars(select(ReportVersion).filter_by(parent_id=vid)).one()
        assert child.file_ids == [files[winner]]
        assert db.get(File, files[winner]).report_id == child.report_id
        assert db.get(File, files[1 - winner]).report_id is None
        assert (
            db.get(Report, child.report_id).examination_id
            == db.get(Task, task["id"]).examination_id
        )
        assert db.get(File, parent["current"]["fileIds"][0]).report_id == parent["id"]
        assert db.get(Report, child.report_id).status == "PENDING_CHECK"


def test_unresolved_registration_feedback_blocks_completion(doctor, nurse, bound):
    pid, patient = bound
    url, task = setup(doctor, pid, nurse)
    text = "右肺上叶结节与原片对照稳定。"
    report = submit(patient, url, text)
    vid = deliver(nurse, url, task, report)
    verify(doctor, url, vid, text)
    before = doctor.get(url)
    problem = patient.post(
        "/feedback",
        {
            "taskId": before["task"]["id"],
            "content": "请核实登记日期",
            "dispute": "EXAM",
        },
    )
    path = "/feedback/" + problem["id"]
    for status in ("OPEN", "ESCALATED"):
        stale = doctor.post(
            url + "/completion-reviews", completion(doctor.get(url), vid), status=409
        )
        assert stale["code"] == "REVIEW_REQUIRED"
        verify(doctor, url, vid, text)
        rejected = doctor.post(
            url + "/completion-reviews", completion(doctor.get(url), vid), status=409
        )
        assert "未结患者反馈" in rejected["message"]
        assert patient.get(url)["status"] == "OPEN" and not patient.get(url)["result"]
        if status == "OPEN":
            escalated = nurse.post(
                path + "/escalate", version(problem, comment="院内核对经过")
            )
    answered = doctor.post(
        path + "/replies", version(escalated, content="已核实原件，登记日期正确")
    )
    doctor.post(
        url + "/completion-reviews", completion(doctor.get(url), vid), status=409
    )
    doctor.post(
        path + "/replies", version(answered, content="已复核原件", resolve=True)
    )
    assert "院内核对经过" not in str(patient.get("/feedback"))
    assert doctor.get(url)["examinedAt"] == before["examinedAt"]
    verify(doctor, url, vid, text)
    doctor.post(url + "/completion-reviews", completion(doctor.get(url), vid))
    assert patient.get(url)["status"] == "COMPLETED"
