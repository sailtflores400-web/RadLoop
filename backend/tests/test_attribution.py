"""T3. A literal mention is not an assessment of the selected target."""

from datetime import datetime

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import Decision

from .test_manual import completion, deliver, submit, verify
from .test_plans import plan, register, setup, version
from .test_records import sign, target


@pytest.mark.parametrize(
    "line",
    [
        "右肺上叶结节，建议下次复查。",
        "右肺上叶结节拟于明年复查。",
        "右肺上叶结节需补证。",
        "右肺上叶结节仅记录，左肺下叶结节稳定。",
        "右肺上叶结节不在本次评价范围。",
        "右肺上叶结节未进行评估。",
        "右肺上叶结节待补证。",
    ],
)
def test_mention_or_other_target_is_insufficient(doctor, nurse, bound, line):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    vid = deliver(nurse, url, task, submit(p, url, line))
    verify(doctor, url, vid, line, status=409)
    doctor.post(
        url + "/completion-reviews", completion(doctor.get(url), vid), status=409
    )
    assert doctor.get(url)["task"]["status"] == "PENDING_REVIEW"
    assert not p.get(url)["result"]
    with Session(engine()) as db:
        assert not db.scalar(
            select(Decision).where(Decision.decision == "CONFIRM_TARGET")
        )


def test_truncating_or_combining_statements_is_not_a_quote(doctor, nurse, bound):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    prefix = "右肺上叶结节稳定"
    positive = prefix + "，已评价。"
    other = "左肺下叶仅记录。"
    vid = deliver(nurse, url, task, submit(p, url, positive + other))
    verify(doctor, url, vid, prefix, status=422)
    verify(doctor, url, vid, positive + other, status=422)
    verify(doctor, url, vid, positive)
    doctor.post(url + "/completion-reviews", completion(doctor.get(url), vid))
    assert p.get(url)["result"]


def test_anchor_must_cite_right_statement_even_for_linked_report(doctor, nurse, bound):
    pid, p = bound
    t = target(doctor, pid)
    wrong = "左肺下叶结节仅记录。"
    right = "建议复查右肺上叶结节。"
    original = sign(doctor, pid, t["id"], wrong + "\n" + right)
    vid = doctor.get("/reports/" + original["id"])["current"]["id"]
    r = doctor.post("/followup-plans", {"plan": plan(pid, t["id"], vid)})
    url = "/rounds/" + r["id"]
    task = register(doctor, doctor.get(url))
    path = "/followup-tasks/" + task["id"]
    assigned = doctor.post(
        path + "/assign", version(task, nurseId=nurse.get("/auth/me")["id"])
    )
    doctor.post(url + "/publications", version(doctor.get(url)))
    nurse.post(path + "/accept", version(assigned))
    line = "右肺上叶结节已与原片对照。"
    observed = deliver(nurse, url, path, submit(p, url, line))
    verify(doctor, url, observed, line, anchor=wrong, status=422)
    verify(doctor, url, observed, line, anchor=right)
    with Session(engine()) as db:
        decision = db.scalar(
            select(Decision).where(Decision.decision == "CONFIRM_TARGET")
        )
        assert {q["quote"] for q in decision.snapshot["quotes"]} == {right, line}


def test_month_deadline_is_end_of_local_month(doctor, nurse, bound, monkeypatch):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)

    class Calendar(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls.fromisoformat(instant).astimezone(tz)

    monkeypatch.setattr("backend.services.query.datetime", Calendar)
    for instant, expected in [
        ("2026-09-01T00:00:00+08:00", False),
        ("2026-09-30T15:59:59+00:00", False),
        ("2026-09-30T16:00:00+00:00", True),
    ]:
        assert nurse.get(task)["overdue"] is expected
        assert p.get(url)["overdue"] is expected
        assert doctor.get(url)["overdue"] is expected


def test_cross_target_replacement_cannot_prove_completion(doctor, nurse, bound):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    original = "左肺下叶结节已评价。右肺上叶结节未评价。"
    vid = deliver(nurse, url, task, submit(p, url, original))
    doctor.post(
        url + "/supplement-requests",
        version(doctor.get(url), reportVersionId=vid, reason="缺右侧评价"),
    )
    different = "更正左肺下叶结节已评价一句，右肺上叶结节稳定。"
    sid = deliver(
        nurse,
        url,
        task,
        submit(p, url, different, vid, signed_at="2026-09-13T11:30:00+08:00"),
    )
    verify(doctor, url, sid, different, status=409)
    assert not p.get(url)["result"]
