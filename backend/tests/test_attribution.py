"""T3. A literal mention is not an assessment of the selected target."""

from datetime import datetime

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import Decision

from .test_manual import completion, deliver, submit, verify
from .test_plans import plan, register, setup, version
from .test_read_projections import reads
from .test_records import sign, target


@pytest.mark.parametrize(
    "line",
    [
        "右肺上叶结节，建议下次复查。",
        "右肺上叶结节拟于明年复查。",
        "右肺上叶结节请于2027年3月复查胸部 CT。",
        "右肺上叶结节未与前片比较。",
        "右肺上叶结节尚未完成对照。",
        "右肺上叶结节需补证。",
        "右肺上叶结节仅记录，左肺下叶结节稳定。",
        "右肺上叶结节不在本次评价范围。",
        "右肺上叶结节未进行评估。",
        "右肺上叶结节待补证。",
        "右肺上叶结节原比较结论撤回，现存记录无法确定是否完成对照。",
        "右肺上叶结节是否已完成对照尚不明确。",
        "撤销右肺上叶结节稳定的结论。",
        "右肺上叶结节本次没有评价。",
        "右肺上叶结节本次不具备对照条件。",
        "右肺上叶结节上次已见，本次资料不足。",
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


@pytest.mark.parametrize(
    "mode",
    [
        "unchanged",
        "unrelated",
        "target_first",
        "cancel_advice",
        "other_denial",
        "revoked",
        "other_version",
        "wrong_quote",
    ],
)
def test_preserve_explicit_parent_assessment_only_with_a_verified_link(
    doctor, nurse, bound, mode
):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    reviewed = "右肺上叶结节对照原片未增大。"
    parent = deliver(nurse, url, task, submit(p, url, reviewed))
    doctor.post(
        url + "/supplement-requests",
        version(doctor.get(url), reportVersionId=parent, reason="核实补充意见"),
    )
    supplement = {
        "cancel_advice": "撤销右肺上叶结节于2027年3月复查胸部 CT 的建议。",
        "other_denial": "更正左肺下叶结节较前稳定一句，左肺下叶结节本次未评价。",
        "target_first": "右肺上叶结节，建议2027年3月复查胸部 CT。",
        "unrelated": "左侧胸膜增厚原句有误，更正为左侧胸膜未见增厚。",
        "revoked": "右肺上叶结节对照结论撤回，本次未评价。",
    }.get(mode, "建议2027年3月复查胸部 CT，对照右肺上叶结节。")
    vid = deliver(
        nurse,
        url,
        task,
        submit(p, url, supplement, parent, signed_at="2026-09-13T11:30:00+08:00"),
    )
    r = doctor.get(url)
    assert r["status"] == "OPEN"

    def span(vid, quote):
        return {"versionId": vid, "quote": quote, "start": 0, "end": len(quote)}

    old = span(
        vid if mode == "other_version" else parent,
        reviewed if mode != "wrong_quote" else reviewed[1:],
    )
    body = version(
        r,
        comment="已逐句核对补充范围，原评价未变",
        targetId=r["targetId"],
        evidenceIds=[vid],
        attribution=[dict(**span(vid, supplement), preserved=old)],
        anchorVersionId=r["plan"]["sourceVersionId"],
        anchorQuote="虚构原文，建议对照复查。",
    )
    success = mode in (
        "unchanged",
        "unrelated",
        "target_first",
        "cancel_advice",
        "other_denial",
    )
    doctor.post(
        url + "/target-reviews",
        body,
        status=200 if success else 409 if mode == "revoked" else 422,
    )
    doctor.post(
        url + "/completion-reviews",
        completion(doctor.get(url), vid),
        status=200 if success else 409,
    )
    if success:
        with Session(engine()) as db:
            d = db.scalar(
                select(Decision).where(Decision.decision == "CONFIRM_COMPLETE")
            )
            quotes = d.snapshot["quotes"]
            assert {parent, vid} <= {q["versionId"] for q in quotes}
            assert any(
                q["quote"] == reviewed and q["versionId"] == parent for q in quotes
            )
        assert p.get(url)["result"]
    else:
        assert not p.get(url)["result"]


@pytest.mark.parametrize(
    "statement,matching",
    [
        ("右肺上叶结节与四月影像对照，体积稳定。", False),
        ("右肺上叶结节与2026年1月11日原片比较无变化。", False),
        ("右肺上叶结节较2026-04-12影像大小稳定。", False),
        ("右肺上叶结节较2026-01-10影像大小稳定。", True),
        ("右肺上叶结节与一月影像对照稳定。", True),
        ("右肺上叶结节与二〇二六年一月十日原片比较无变化。", True),
        ("左肺下叶结节与4月前片对照稳定，右肺上叶结节与1月原片比较无变化。", True),
        ("右肺上叶结节与1月原片比较无变化，建议复查时与4月影像继续对照。", True),
    ],
)
def test_explicit_comparison_precision_and_subject(
    doctor, nurse, bound, statement, matching
):
    pid, patient = bound
    url, task = setup(doctor, pid, nurse)
    vid = deliver(nurse, url, task, submit(patient, url, statement))
    answer = verify(doctor, url, vid, statement, status=200 if matching else 409)
    if not matching:
        assert "对照时间不同" in answer["message"]
    doctor.post(
        url + "/completion-reviews",
        completion(doctor.get(url), vid),
        status=200 if matching else 409,
    )
    assert bool(patient.get(url)["result"]) is matching


def test_review_with_multiple_preserved_parents_reads_each_collection_once(
    doctor, nurse, bound
):
    pid, patient = bound
    url, task = setup(doctor, pid, nurse)
    line = "右肺上叶结节与上次相比稳定。"
    extra = "建议2027年3月复查胸部 CT，对照右肺上叶结节。"

    def checked(text, parent=None):
        doc = submit(patient, url, text, parent)
        d = nurse.get(doc)
        nurse.post(doc + "/checks", version(d, matches=True, comment="院外资料完整"))
        return {
            "versionId": d["current"]["id"],
            "quote": text,
            "start": 0,
            "end": len(text),
        }

    spans = []
    for _ in range(3):
        prior = checked(line)
        spans.append(dict(**checked(extra, prior["versionId"]), preserved=prior))
    ids = [q["versionId"] for q in spans]
    nurse.post(
        task + "/submit-review",
        version(nurse.get(task), reportVersionIds=ids, comment="请审核"),
    )
    r = doctor.get(url)
    body = version(
        r,
        comment="已核实各原评价仍有效",
        targetId=r["targetId"],
        evidenceIds=ids,
        attribution=spans,
        anchorVersionId=r["plan"]["sourceVersionId"],
        anchorQuote="虚构原文，建议对照复查。",
    )
    with reads() as confirm:
        doctor.post(url + "/target-reviews", body)
    with reads() as detail:
        current = doctor.get(url)
    review = current["verification"]
    assert review["current"] and len(review["citations"]) == 2 * len(ids) + 1
    with reads() as complete:
        doctor.post(
            url + "/completion-reviews",
            dict(completion(current, ids[0]), evidenceIds=ids),
        )
    assert patient.get(url)["result"]
    for statements in (confirm, detail, complete):
        # A separate set-based freshness check may select version IDs.
        assert sum("report_version.content" in q for q in statements) == 1
        assert sum("report.code" in q for q in statements) == 1
