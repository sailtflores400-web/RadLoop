"""A draft can be revised. Registration and a returned report are separate facts."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import Examination, File, Report
from backend.models.execution import Task
from backend.models.identity import Audit

from .test_plans import setup, version
from .test_records import file


def payload(task, fid, **changes):
    return dict(
        version(
            task,
            taskId=task["id"],
            hospital="虚构乙院",
            examDate="2026-09-11",
            content="已按原件复核医院和日期。",
            signedAt="2026-09-12T11:30:00+08:00",
            fileIds=[fid],
            supplementsVersionId=None,
        ),
        **changes,
    )


def test_wrong_draft_can_be_resubmitted_without_changing_a_registered_exam(
    doctor, nurse, bound, api, database
):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    old = p.get(url)["task"]
    fid = file(p)
    nurse.post(
        task + "/examination",
        version(nurse.get(task), date="2026-09-11", hospital="虚构乙院"),
    )
    p.post("/reports", payload(old, fid), status=409)
    current = p.get(url)["task"]
    body = payload(current, fid)
    wrong = [
        {"hospital": "虚构甲院"},
        {"examDate": "2026-09-10"},
        {"hospital": "虚构甲院", "examDate": "2026-09-10"},
    ]
    for changes in wrong:
        result = p.post("/reports", dict(body, **changes), status=422)
        assert "虚构乙院" not in result["message"]
    api.login("nurseb", database).post("/reports", body, status=403)
    assert p.get(url)["task"] == current and not p.get(url)["reports"]
    with Session(engine()) as db:
        exam_id = db.get(Task, current["id"]).examination_id
        assert db.get(File, fid).report_id is None
    d = p.post("/reports", body, key="fixedDraft")
    assert p.post("/reports", body, key="fixedDraft") == d
    p.post("/reports", body, status=409)
    doc = "/reports/" + d["id"]
    parent = nurse.get(doc)
    nurse.post(doc + "/supplement-requests", version(parent, reason="请补充本次原件"))
    after = p.get(url)
    assert after["task"]["needsSupplement"]
    second_id = file(p)
    supplement = payload(
        after["task"], second_id, supplementsVersionId=parent["current"]["id"]
    )
    for changes in wrong:
        p.post("/reports", dict(supplement, **changes), status=422)
    p.post("/reports", dict(supplement, supplementsVersionId=None), status=409)
    nurse.post(
        task + "/examination",
        version(nurse.get(task), date="2026-09-10", hospital="虚构甲院"),
        status=409,
    )
    assert p.get(url)["task"] == after["task"]
    s = p.post("/reports", supplement)
    detail = nurse.get("/reports/" + s["id"])
    assert detail["supplementsVersionId"] == parent["current"]["id"]
    assert not p.get(url)["task"]["needsSupplement"]
    assert nurse.get(doc)["current"] == parent["current"]
    with Session(engine()) as db:
        exam = db.get(Examination, exam_id)
        assert (
            exam.hospital == "虚构乙院" and exam.exam_date.isoformat() == "2026-09-11"
        )
        assert exam.version == 1 and exam.recorded_by == nurse.get("/auth/me")["id"]
        assert db.get(Task, current["id"]).examination_id == exam_id
        assert [db.get(Report, x["id"]).examination_id for x in [d, s]] == [
            exam_id,
            exam_id,
        ]
        changes = [
            c
            for entry in db.scalars(select(Audit))
            for c in entry.changes or []
            if c["id"] == exam_id
        ]
        assert len(changes) == 1 and changes[0]["before"] is None


def test_first_report_and_nurse_registration_cannot_commit_competing_exams(
    doctor, nurse, bound
):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    current = p.get(url)["task"]
    fid = file(p)
    submissions = [
        (p, "/reports", payload(current, fid)),
        (
            nurse,
            task + "/examination",
            version(current, date="2026-09-10", hospital="虚构甲院"),
        ),
    ]
    ready = Barrier(2)

    def send(i):
        client, route, body = submissions[i]
        ready.wait(timeout=10)
        return client.api.post(
            "/api/v1" + route,
            json=body,
            headers={
                "Authorization": "Bearer " + client.token,
                "Idempotency-Key": "competingExam" + str(i),
            },
        )

    with ThreadPoolExecutor(2) as pool:
        replies = list(pool.map(send, range(2)))
    assert sorted(r.status_code for r in replies) == [200, 409]
    upload_won = replies[0].status_code == 200
    with Session(engine()) as db:
        task_row = db.get(Task, current["id"])
        exam = db.get(Examination, task_row.examination_id)
        assert exam.hospital == ("虚构乙院" if upload_won else "虚构甲院")
        assert exam.exam_date.isoformat() == (
            "2026-09-11" if upload_won else "2026-09-10"
        )
        assert bool(db.get(File, fid).report_id) == upload_won
        assert (
            len(list(db.scalars(select(Examination).filter_by(patient_id=pid)))) == 2
        )  # signed plan basis and this check
    assert p.get(url)["materialReceipt"] == ("PENDING_CHECK" if upload_won else "NONE")
