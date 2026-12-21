"""A worker lease, an HTTP request and a response with model usage are distinct."""

import json
import time
from contextlib import contextmanager
from datetime import timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.api import create_app
from backend.db import ROOT, engine
from backend.models.work import Attempt, Result
from backend.worker import claim, commit, heartbeat, step
from inference.provider import Config, infer
from inference.sglang import Transport
from inference.tests.replacement import gateway
from inference.validation import request

from .conftest import Client
from .test_inference import add_report, drain, findings, ledger, record
from .test_worker_recovery import settings


@contextmanager
def practice(database, reply, *, models=None, **options):
    with gateway(reply, "/v1/chat/completions", models=models) as endpoint:
        cfg = Config(
            provider="http",
            protocol="sglang",
            prompt="radloop-extract-v2",
            model="local-synthetic",
            endpoint=endpoint,
            retries=options.pop("retries", 0),
            **options,
        )
        with TestClient(create_app(cfg)) as http:
            doc = Client(http).login("doc", database)
            admin = Client(http).login("manager", database)
            pid, target = record(doc)
            add_report(doc, pid, target)
            yield cfg, doc, admin, pid, target


def response(content, model="local-synthetic"):
    return (
        200,
        json.dumps(
            {
                "model": model,
                "id": "never-copy-this-reply-id",
                "usage": {"prompt_tokens": 28, "completion_tokens": 17},
                "choices": [
                    {
                        "finish_reason": "stop",
                        "message": {"role": "assistant", "content": content},
                    }
                ],
            }
        ).encode(),
        0,
    )


def test_separate_traffic_rechecks_and_decisions(database):
    seen = []

    def reply(payload):
        seen.append(payload)
        return response(
            (ROOT / "inference/examples/responses/schedule.json").read_text()
        )

    with practice(database, reply) as (config, doc, admin, pid, target):
        heartbeat(config, "worker")
        drain(config)
        (gap,) = findings(doc, pid)
        detail = doc.get("/audit-findings/" + gap["id"])
        assert "仅为测试候选" not in str(detail["extractions"])
        ledger(doc, target)
        drain(config)
        (missing,) = findings(doc, pid)
        doc.post(
            "/audit-findings/" + missing["id"] + "/dismiss",
            {"expectedVersion": missing["version"], "reason": "复核后驳回虚构提示"},
        )
        monitor = admin.get("/system/monitor")
        assert len(seen) == 1
        activity = monitor["activity"]
        assert activity["jobs"] == activity["sent"] == activity["responses"] == 1
        assert activity["modelReplies"] == activity["succeeded"] == 1
        assert activity["reconciliations"] == activity["issues"] == 2
        assert activity["decisions"] == 1
        assert activity["failed"] == activity["retries"] == 0
        assert monitor["configuration"]["protocol"] == "sglang"
        assert monitor["configuration"]["modelStatus"] != "READY"
        assert all(
            t not in str(monitor) for t in ("右肺", "never-copy", "驳回虚构", pid)
        )
        doc.get("/system/monitor", status=403)
        with Session(engine()) as db:
            observations = db.scalars(
                select(Attempt).order_by(Attempt.created_at)
            ).all()
            assert observations[0].transport["status"] == 200
            assert all(a.transport is None for a in observations[1:])
            assert "never-copy" not in str(observations[0].transport)


def test_rejected_input_is_never_an_http_call(database):
    received = []
    with practice(database, received.append, max_input=5) as (cfg, _, admin, _, _):
        drain(cfg)
        assert not received
        activity = admin.get("/system/monitor")["activity"]
        assert activity["jobs"] == activity["failed"] == 1
        assert activity["sent"] == activity["responses"] == activity["unknown"] == 0


def test_invalid_generation_is_a_model_reply_but_never_a_candidate(database):
    with practice(database, lambda _: response("not json")) as (
        cfg,
        doc,
        admin,
        pid,
        _,
    ):
        drain(cfg)
        assert not findings(doc, pid)
        monitor = admin.get("/system/monitor")
        a = monitor["activity"]
        assert a["sent"] == a["responses"] == a["modelReplies"] == a["failed"] == 1
        assert a["succeeded"] == a["issues"] == 0
        assert "INVALID_JSON" in str(monitor["incidents"])
        assert "not json" not in str(monitor)


def test_monitor_separates_idle_generation_and_lost_heartbeat(database, monkeypatch):
    received = []

    def reply(payload):
        received.append(payload)
        return response(
            (ROOT / "inference/examples/responses/schedule.json").read_text()
        )

    models = b'{"data":[{"id":"local-synthetic","owned_by":"sglang"}]}'
    with practice(database, reply, models=models) as (cfg, _, admin, _, _):
        url = "/system/monitor"
        offline = admin.get(url)
        assert not offline["configuration"]["workerOnline"]
        assert offline["services"][-1]["status"] == "OFFLINE"
        assert "Worker" in offline["services"][-1]["description"]
        heartbeat(cfg, "ready")
        initial = admin.get(url)
        assert initial["configuration"]["modelStatus"] == "READY"
        assert initial["services"][-1]["status"] == "NO_RECENT_RESULT"
        assert initial["activity"]["sent"] == 0 and not received
        drain(cfg)
        with Session(engine()) as db:
            last = db.scalar(
                select(Attempt).where(Attempt.stage == "INFER")
            ).finished_at
        monkeypatch.setattr("backend.services.operations.now", lambda: tick)
        monkeypatch.setattr("backend.worker.now", lambda: tick)
        tick = last + timedelta(minutes=5)
        heartbeat(cfg, "ready")
        recent = admin.get(url)
        assert recent["services"][-1]["status"] == "ONLINE"
        tick += timedelta(seconds=1)
        idle = admin.get(url)
        assert idle["services"][-1]["status"] == "NO_RECENT_RESULT"
        assert "5 分钟" in idle["services"][-1]["description"]
        assert idle["configuration"]["workerOnline"]
        assert idle["activity"] == recent["activity"]
        tick += timedelta(seconds=30)
        gone = admin.get(url)
        assert all(s["status"] == "OFFLINE" for s in gone["services"][-2:])
        assert gone["configuration"]["modelStatus"] is None
        heartbeat(cfg, "ready")
        settings(admin, False)
        disabled = admin.get(url)
        assert disabled["services"][-1]["status"] == "INACTIVE"
        assert "管理员关闭" in disabled["services"][-1]["description"]
        assert disabled["configuration"]["modelStatus"] is None
        assert not disabled["configuration"]["enabled"]
        assert len(received) == 1


def test_missing_provider_and_model_are_different(database, admin, monkeypatch):
    service = admin.get("/system/monitor")["services"][-1]
    assert service["status"] == "INACTIVE" and "未配置" in service["description"]
    with practice(database, lambda _: None, models=b'{"data":[]}') as (
        cfg,
        _,
        manager,
        _,
        _,
    ):
        heartbeat(cfg, "mismatch")
        result = manager.get("/system/monitor")
        assert result["configuration"]["modelStatus"] == "MODEL_MISMATCH"
        assert result["services"][-1]["status"] == "OFFLINE"
        assert "未提供配置的模型" in result["services"][-1]["description"]
        monkeypatch.setattr("backend.worker.model_status", lambda _: "UNAVAILABLE")
        heartbeat(cfg, "mismatch")
        result = manager.get("/system/monitor")
        assert "不可达" in result["services"][-1]["description"]
        assert result["services"][-1]["status"] == "OFFLINE"
        assert not result["activity"]["sent"]


def test_generation_timeout_with_a_reachable_model_is_degraded(database):
    with practice(
        database,
        lambda _: (200, b"{}", 0.22),
        models=b'{"data":[{"id":"local-synthetic","owned_by":"sglang"}]}',
        timeout=0.1,
    ) as (cfg, doc, admin, pid, _):
        heartbeat(cfg, "slow")
        drain(cfg)
        monitor = admin.get("/system/monitor")
        assert monitor["configuration"]["modelStatus"] == "READY"
        service = monitor["services"][-1]
        assert service["status"] == "DEGRADED" and "超时" in service["description"]
        activity = monitor["activity"]
        assert activity["sent"] == activity["failed"] == 1
        assert not activity["responses"] and not activity["modelReplies"]
        assert not findings(doc, pid)


def test_rate_limited_then_empty_is_one_job_and_two_transmissions(database):
    empty = json.dumps({"kind": "schedule", "schemaVersion": "1.0", "candidates": []})
    responses = [(429, b"not a model reply", 0), response(empty)]
    with practice(database, lambda _: responses.pop(0), retries=1) as (
        cfg,
        doc,
        admin,
        pid,
        _,
    ):
        assert step(cfg, "first") and not step(cfg, "too-early")
        (job,) = doc.get("/audit-jobs")["items"]
        path = "/audit-jobs/" + job["id"]
        assert "extraction" not in job["diagnostics"]
        assert "extraction" not in doc.get(path)["diagnostics"]
        time.sleep(1.05)
        drain(cfg)
        assert not responses and not findings(doc, pid)
        assert doc.get(path)["diagnostics"]["extraction"] == "not_mentioned"
        (finished,) = doc.get("/audit-jobs")["items"]
        assert finished["diagnostics"]["extraction"] == "not_mentioned"
        assert "patientId" not in finished and "versionIds" not in finished
        assert "右肺" not in str(finished)
        assert "not_mentioned" not in str(admin.get("/audit-jobs"))
        summary = admin.get("/system/monitor")["activity"]
        assert summary["jobs"] == summary["failed"] == summary["succeeded"] == 1
        assert summary["retries"] == summary["modelReplies"] == 1
        assert summary["sent"] == summary["responses"] == summary["attempts"] == 2


def test_expired_worker_can_only_fill_its_own_technical_observation(database):
    def reply(_):
        return response(
            (ROOT / "inference/examples/responses/schedule.json").read_text()
        )

    with practice(database, reply, retries=1) as (cfg, doc, admin, pid, _):
        first = claim(cfg, "first", lease_seconds=0)
        trace = Transport()
        out = infer(request(json.dumps(first.payload).encode()), cfg, observation=trace)
        drain(cfg)
        (original,) = findings(doc, pid)
        assert admin.get("/system/monitor")["activity"]["unknown"] == 1
        assert not commit(cfg, first, result=out, observation=trace)
        assert not commit(cfg, first, result=out, observation=Transport())
        assert findings(doc, pid) == [original]
        activity = admin.get("/system/monitor")["activity"]
        assert activity["modelReplies"] == activity["sent"] == 2
        assert activity["issues"] == activity["jobs"] == activity["retries"] == 1
        assert activity["unknown"] == 0
        with Session(engine()) as db:
            assert len(db.scalars(select(Result)).all()) == 1
            before = db.get(Attempt, first.token)
            assert before.error == "LEASE_EXPIRED" and before.transport["model_reply"]


def test_reconciliation_error_is_not_an_inference_failure(database):
    def broken(*_):
        raise RuntimeError("private error")

    def reply(_):
        return response(
            (ROOT / "inference/examples/responses/schedule.json").read_text()
        )

    with practice(database, reply) as (cfg, _, admin, _, _):
        assert step(cfg, "first") and step(cfg, "next", reconciler=broken)
        monitor = admin.get("/system/monitor")
        a = monitor["activity"]
        assert a["sent"] == a["reconcileFailed"] == a["succeeded"] == 1
        assert a["failed"] == 0 and "RECONCILE_ERROR" in str(monitor["incidents"])
        assert "private error" not in str(monitor)
