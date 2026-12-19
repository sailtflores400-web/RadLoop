"""Failures at a loopback test gateway, real Worker, database and monitor."""

import json
import time

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import ROOT, engine
from backend.models.work import Attempt, Job, Result
from backend.worker import step

from .test_inference import drain, findings
from .test_model_monitor import practice, response


@pytest.mark.parametrize(
    "mode,error,attempts",
    [
        ("busy", "HTTP_429", 2),
        ("timeout", "TIMEOUT", 2),
        ("malformed", "INVALID_JSON", 1),
        ("truncated", "TRUNCATED_RESPONSE", 1),
        ("schema", "INVALID_STRUCTURE", 1),
        ("empty", None, 1),
        ("fabricated", "QUOTE_NOT_FOUND", 1),
        ("wrong_version", "WRONG_DOCUMENT", 1),
    ],
)
def test_worker_rejection_budget_and_monitored_outcome(database, mode, error, attempts):
    sent = []
    private = "虚构内部原文片段"

    def reply(raw):
        sent.append(raw)
        if mode == "busy":
            return 429, private.encode(), 0
        if mode == "timeout":
            return 200, b"{}", 0.23
        if mode == "malformed":
            return response(private + "{")
        base = json.loads(
            (ROOT / "inference/examples/responses/schedule.json").read_bytes()
        )
        item = base["candidates"][0]
        if mode == "schema":
            del item["target"]
        if mode == "empty":
            base["candidates"] = []
        if mode == "fabricated":
            item["evidence"][0]["quote"] = private
        if mode == "wrong_version":
            item["evidence"][0]["version"] += 1
        status, answer, delay = response(json.dumps(base, ensure_ascii=False))
        if mode == "truncated":
            truncated = json.loads(answer)
            truncated["choices"][0]["finish_reason"] = "length"
            answer = json.dumps(truncated).encode()
        return status, answer, delay

    with practice(
        database, reply, retries=1, timeout=0.1 if mode == "timeout" else 3
    ) as (cfg, doc, admin, pid, _):
        assert step(cfg, "first")
        if attempts == 2:
            assert not step(cfg, "backoff")
            time.sleep(1.1)
        drain(cfg)
        assert len(sent) == attempts
        with Session(engine()) as db:
            j = db.scalars(select(Job)).one()
            assert j.status == ("FAILED" if error else "SUCCEEDED")
            assert j.last_error == error
            results = list(db.scalars(select(Result)))
            assert len(results) == (0 if error else 1)
            if not error:
                assert not results[0].validated["result"]["candidates"]
            stages = list(db.scalars(select(Attempt).filter_by(stage="INFER")))
            assert [a.error for a in stages] == [error] * attempts
            assert all(a.transport["sent"] for a in stages)
        assert not findings(doc, pid)
        assert not doc.get("/rounds")["total"]
        monitor = admin.get("/system/monitor")
        activity = monitor["activity"]
        assert (
            activity["jobs"] == 1
            and activity["attempts"] == activity["sent"] == attempts
        )
        assert activity["retries"] == attempts - 1
        assert activity["responses"] == (0 if mode == "timeout" else attempts)
        assert activity["failed"] == (attempts if error else 0)
        assert (
            activity["succeeded"] == activity["reconciliations"] == (0 if error else 1)
        )
        assert activity["issues"] == activity["decisions"] == 0
        assert private not in str(monitor) and "右肺上叶结节" not in str(monitor)
        assert private not in str(admin.get("/audit-jobs"))
        print(mode, error, "sets", len(results), json.dumps(activity))


@pytest.mark.parametrize("replacement", ["d1", "d2"])
def test_worker_distinguishes_comparison_from_direct_parent(
    doctor, nurse, bound, ai, database, replacement
):
    from .conftest import Client
    from .test_inference import CONFIG
    from .test_manual import deliver, submit
    from .test_plans import setup, version

    pid, patient = bound
    url, task = setup(doctor, pid, nurse)
    old = "右肺上叶结节本次未评价。"
    new = "更正右肺上叶结节本次未评价一句，右肺上叶结节对照前片稳定。"
    original = doctor.get(url)["plan"]["sourceVersionId"]
    parent = deliver(nurse, url, task, submit(patient, url, old))
    ai.post(
        url + "/comparison",
        version(ai.get(url), versionId=original, reason="已核实同一目标的一月原件"),
    )

    def answer(payload, _):
        req = json.loads(payload)
        docs = req["documents"]
        fact = {
            "exam": "胸部 CT",
            "target": "右肺上叶结节",
            "qualifiers": [],
            "evidence": [
                {"ref": docs[-1]["ref"], "version": 1, "quote": docs[-1]["text"]}
            ],
            "assessment": "explicitly_not_evaluated",
        }
        if req["kind"] == "addendum":
            fact.update(
                action="replace",
                replaces={
                    "ref": replacement,
                    "version": 1,
                    "quote": next(d["text"] for d in docs if d["ref"] == replacement),
                },
                assessment="evaluated",
                next=None,
            )
        return json.dumps(
            {
                "schemaVersion": req["schemaVersion"],
                "kind": req["kind"],
                "candidates": [fact],
            }
        ).encode()

    def run_worker():
        for _ in range(8):
            if not step(CONFIG, "parent-test", provider=answer):
                return
        pytest.fail("Worker queue did not drain")

    run_worker()
    assert [i["kind"] for i in findings(ai, pid)] == ["INSUFFICIENT"]
    ai.post(
        url + "/supplement-requests",
        version(ai.get(url), reportVersionId=parent, reason="核对指定目标的比较"),
    )
    v = submit(
        Client(ai.api, patient.token),
        url,
        new,
        parent,
        signed_at="2026-09-13T11:30:00+08:00",
    )
    latest = deliver(ai.login("nurse", database), url, task, v)
    run_worker()
    with Session(engine()) as db:
        j = db.scalars(select(Job).order_by(Job.created_at.desc())).first()
        assert j.mapping == {"d1": original, "d2": parent, "d3": latest}
        attempts = list(db.scalars(select(Attempt).filter_by(job_id=j.id)))
        assert [a.stage for a in attempts].count("INFER") == 1
        new_set = db.scalar(select(Result).filter_by(job_id=j.id))
        if replacement == "d1":
            assert j.status == "FAILED" and j.last_error == "INVALID_REPLACEMENT"
            assert not new_set and len(attempts) == 1
        else:
            assert j.status == "SUCCEEDED" and new_set and len(attempts) == 2
        assert ai.get(url)["status"] == "OPEN" and not patient.get(url)["result"]
        issues = findings(ai, pid)
        assert not any(
            latest in i["versionIds"] and i["kind"] != "DATA_GAP" for i in issues
        )
        print(
            replacement,
            j.status,
            j.last_error,
            "sets",
            int(bool(new_set)),
            "issues",
            len(issues),
        )
