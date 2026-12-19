"""Review format 1.1, synthetic provider; no generated result is a decision."""

import json
from contextlib import contextmanager

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.api import create_app
from backend.db import engine
from backend.models.work import Job, Result
from backend.worker import step
from inference.provider import Config
from inference.sglang import REVIEW_PROMPT_ID

from .conftest import Client
from .test_inference import calls, findings
from .test_manual import deliver, submit, verify
from .test_plans import setup, version
from .test_proposals import decide

LABEL = "右肺上叶结节"
EVALUATED = LABEL + "同层面对照，大小稳定。"
NEGATIVE = LABEL + "未评价。"
ADVICE = "建议2027年3月复查胸部 CT，对照右肺上叶结节。"
NEXT = "建议2027年6月复查胸部 CT，对照右肺上叶结节。"
RETRACT = "撤销原右肺上叶结节三月复查建议。"


@contextmanager
def context(doctor, nurse, bound, database):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    config = Config(
        provider="http",
        protocol="sglang",
        model="unit-only",
        endpoint="http://127.0.0.1:1/v1/chat/completions",
        prompt=REVIEW_PROMPT_ID,
    )
    with TestClient(create_app(config)) as http:
        active = Client(http).login("nurse", database)
        doc = Client(http).login("doc", database)
        patient = Client(http, p.token)

        def report(
            text, facts, suggestions, parent=None, withdrawals=(), before_worker=None
        ):
            if parent:
                doc.post(
                    url + "/supplement-requests",
                    version(
                        doc.get(url), reportVersionId=parent, reason="补充本次检查资料"
                    ),
                )
            d = submit(
                patient, url, text, parent, signed_at="2026-09-13T11:30:00+08:00"
            )
            vid = deliver(active, url, task, d)
            if before_worker:
                before_worker()

            def respond(payload, _):
                req = json.loads(payload)
                assert req["schemaVersion"] == "1.1" and req["target"] == LABEL
                assert req["documents"][-1]["text"] == text
                out = {
                    "schemaVersion": "1.1",
                    "kind": req["kind"],
                    "candidates": facts,
                    "recommendations": suggestions,
                }
                if parent:
                    out["withdrawals"] = list(withdrawals)
                return json.dumps(out).encode()

            for _ in range(12):
                if not step(config, "test-review", provider=respond):
                    break
            with Session(engine()) as db:
                j = db.scalar(select(Job).order_by(Job.created_at.desc()))
                assert j.status == "SUCCEEDED" and db.scalar(
                    select(Result).where(Result.job_id == j.id)
                )
            return vid

        yield doc, pid, url, report, patient


def quote(text, ref="d1"):
    return {"ref": ref, "version": 1, "quote": text}


def fact(text=EVALUATED, ref="d1", **fields):
    return dict(
        target=LABEL,
        exam="胸部 CT",
        qualifiers=[],
        evidence=[quote(text, ref)],
        **fields,
    )


def advice(text=ADVICE, ref="d1"):
    month = "03" if text == ADVICE else "06"
    return fact(
        text,
        ref,
        action="recommend",
        timing={
            "raw": f"2027年{int(month)}月",
            "precision": "month",
            "value": "2027-" + month,
        },
        scope=LABEL,
    )


def test_next_only_never_invents_a_correction(doctor, nurse, bound, database):
    with context(doctor, nurse, bound, database) as (doc, pid, url, report, patient):
        parent = report(EVALUATED, [fact(assessment="evaluated")], [])
        new = report(ADVICE, [], [advice(ref="d2")], parent)
        (issue,) = findings(doc, pid)
        assert issue["kind"] == "NEXT_ROUND"
        detail = doc.get("/audit-findings/" + issue["id"])
        assert [e["quote"] for e in detail["evidence"]] == [ADVICE]
        rec = detail["recommendation"]
        assert rec["sourceVersionId"] == new
        decide(doc, rec)
        assert doc.get(url)["status"] == "OPEN" and calls(pid) == 2
        assert "2027-03" not in str(patient.get(url))
        verify(doc, url, new, ADVICE, status=409)


def test_missing_evaluation_and_next_can_coexist(doctor, nurse, bound, database):
    with context(doctor, nurse, bound, database) as (doc, pid, url, report, _):
        report(
            NEGATIVE + ADVICE,
            [fact(NEGATIVE, assessment="explicitly_not_evaluated")],
            [advice()],
        )
        assert {f["kind"] for f in findings(doc, pid)} == {"INSUFFICIENT", "NEXT_ROUND"}
        assert calls(pid) == 1
        (rec,) = doc.get(url)["recommendations"]
        decide(doc, rec)
        assert doc.get(url)["task"]["status"] == "PENDING_REVIEW"
        assert doc.get("/rounds")["total"] == 1


@pytest.mark.parametrize("case", ["same", "conflict", "withdrawal"])
def test_amendments_of_a_pending_recommendation(doctor, nurse, bound, database, case):
    with context(doctor, nurse, bound, database) as (doc, pid, url, report, _):
        parent = report(EVALUATED + ADVICE, [fact(assessment="evaluated")], [advice()])
        (before,) = doc.get(url)["recommendations"]
        if case == "withdrawal":
            withdrawal = {
                "target": LABEL,
                "replaces": quote(ADVICE),
                "evidence": [quote(RETRACT, "d2")],
            }
            report(RETRACT, [], [], parent, [withdrawal])
        else:
            text = ADVICE if case == "same" else NEXT
            report(text, [], [advice(text, "d2")], parent)
        issues = findings(doc, pid)
        if case == "same":
            assert [f["kind"] for f in issues] == ["NEXT_ROUND"]
            (updated,) = doc.get(url)["recommendations"]
            assert updated["id"] == before["id"]
            decide(doc, before, 409)
            decide(doc, updated)
        else:
            decide(doc, before, 409)
            assert [f["kind"] for f in issues] == ["DATA_GAP"]
            assert not any(
                r["status"] == "PENDING_REVIEW" for r in doc.get(url)["recommendations"]
            )
        assert doc.get(url)["status"] == "OPEN" and calls(pid) == 2


def test_another_lesion_cannot_support_new_assessment_or_next(
    doctor, nurse, bound, database
):
    other = "左肺下叶结节较前稳定。"
    wrong = "建议2027年3月复查胸部 CT，仅对照左肺下叶结节。"
    with context(doctor, nurse, bound, database) as (doc, pid, url, report, _):
        suggested = advice()
        suggested["evidence"] = [quote(wrong)]
        report(other + wrong, [fact(other, assessment="evaluated")], [suggested])
        assert {f["kind"] for f in findings(doc, pid)} == {"INSUFFICIENT", "DATA_GAP"}
        assert not doc.get(url)["recommendations"]


def test_verified_supplement_fences_old_approval_before_extraction(
    doctor, nurse, bound, database
):
    with context(doctor, nurse, bound, database) as (doc, pid, url, report, _):
        parent = report(EVALUATED + ADVICE, [fact(assessment="evaluated")], [advice()])
        (before,) = doc.get(url)["recommendations"]
        (original,) = findings(doc, pid)

        def from_old_tab():
            decide(doc, before, 409)
            doc.post(
                "/audit-findings/" + original["id"] + "/corrections",
                version(original, period=before["period"], comment="依据已变化的更正"),
                status=409,
            )

        report(
            NEXT,
            [],
            [advice(NEXT, "d2")],
            parent,
            before_worker=from_old_tab,
        )
        (issue,) = findings(doc, pid)
        assert issue["kind"] == "DATA_GAP"
        assert not any(
            r["status"] == "CONFIRMED" for r in doc.get(url)["recommendations"]
        )


def test_supplement_from_finding_must_name_the_report(doctor, nurse, bound, database):
    with context(doctor, nurse, bound, database) as (doc, pid, url, report, _):
        vid = report(
            NEGATIVE, [fact(NEGATIVE, assessment="explicitly_not_evaluated")], []
        )
        (issue,) = findings(doc, pid)
        request = version(
            doc.get(url),
            reportVersionId=None,
            reason="请补充指定版本",
            findingId=issue["id"],
        )
        doc.post(url + "/supplement-requests", request, status=422)
        assert findings(doc, pid) == [issue]
        doc.post(url + "/supplement-requests", dict(request, reportVersionId=vid))
        assert not findings(doc, pid)
        assert doc.get(url)["task"]["needsSupplement"]


def test_new_decision_does_not_erase_a_withdrawal(doctor, nurse, bound, database):
    from .test_manual import completion

    with context(doctor, nurse, bound, database) as (doc, pid, url, report, _):
        parent = report(EVALUATED + ADVICE, [fact(assessment="evaluated")], [advice()])
        (before,) = doc.get(url)["recommendations"]
        decide(doc, before)
        (approved,) = doc.get(url)["recommendations"]
        text = "右肺上叶结节仍评为稳定。"
        new = report(
            text + RETRACT,
            [
                fact(
                    text,
                    "d2",
                    action="clarify",
                    assessment="evaluated",
                    replaces=quote(EVALUATED),
                )
            ],
            [],
            parent,
            [
                {
                    "target": LABEL,
                    "replaces": quote(ADVICE),
                    "evidence": [quote(RETRACT, "d2")],
                }
            ],
        )
        (issue,) = findings(doc, pid)
        assert issue["kind"] == "DATA_GAP"
        detail = doc.get("/audit-findings/" + issue["id"])
        assert any(e["quote"] == RETRACT for e in detail["evidence"])
        verify(doc, url, new, text)
        doc.post(url + "/completion-reviews", completion(doc.get(url), new))
        assert [f["id"] for f in findings(doc, pid)] == [issue["id"]]
        after = doc.get(url)
        assert after["recommendations"] == [approved]
        doc.post(
            "/recommendations/" + approved["id"] + "/reviews",
            version(
                approved,
                decision="APPROVE_NEXT",
                period=approved["period"],
                registration={"roundVersion": after["version"]},
                comment="旧页面登记",
            ),
            status=409,
        )
        assert doc.get("/rounds")["total"] == 1


@pytest.mark.parametrize(
    "text",
    [
        NEGATIVE,
        ADVICE,
        "右肺上叶结节前次比较结论撤回，资料不足。",
        "右肺上叶结节，建议下次复查胸部 CT。",
    ],
)
def test_literal_evidence_contradicts_model_affirmation(
    doctor, nurse, bound, database, text
):
    with context(doctor, nurse, bound, database) as (doc, pid, url, report, _):
        vid = report(text, [fact(text, assessment="evaluated")], [])
        (issue,) = findings(doc, pid)
        assert issue["kind"] == "INSUFFICIENT" and issue["versionIds"] == [vid]
        detail = doc.get("/audit-findings/" + issue["id"])
        assert detail["extractions"][0]["facts"][0]["assessment"] == "evaluated"
        assert any("核对" in note for note in detail["extractions"][0]["warnings"])
        assert not doc.get(url)["result"]
