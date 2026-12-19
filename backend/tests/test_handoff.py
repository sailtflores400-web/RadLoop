"""T6. Replace only the HTTP peer. Real processes, real HTTP and PostgreSQL."""

import json
import time
from urllib.parse import urlsplit

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.contracts import routes, schema
from backend.db import ROOT, engine
from backend.models.work import Attempt, Job
from backend.services.dispatch import modules
from inference.tests.replacement import gateway
from scripts.demo import running

from .conftest import Client, bind_patient, person
from .test_inference import add_report, findings, ledger, sample
from .test_plans import plan, version
from .test_records import target


def until(get_result, worker):
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        assert worker.poll() is None
        result = get_result()
        if result:
            return result
        time.sleep(0.15)
    raise AssertionError("timed out waiting for the independent Worker")


@pytest.mark.parametrize("protocol", ["contract", "sglang"])
def test_http_handoff(database, monkeypatch, tmp_path, protocol):
    chat = protocol == "sglang"
    path = "/v1/chat/completions" if chat else "/v1/candidates"
    prompt = "radloop-extract-v1" if chat else "test-only"
    records = []

    def reply(data):
        body = json.loads(data)
        records.append(json.loads(body["messages"][1]["content"]) if chat else body)
        if records[-1] != sample("schedule"):
            return 422, b"", 0
        result = (ROOT / "inference/examples/responses/schedule.json").read_bytes()
        if chat:
            message = {"role": "assistant", "content": result.decode()}
            result = json.dumps(
                {"choices": [{"message": message, "finish_reason": "stop"}]}
            ).encode()
        return 200, result, 0

    with gateway(reply, path) as endpoint:
        config = tmp_path / "replacement.toml"
        config.write_text(
            f'provider = "http"\nendpoint = "{endpoint}"\nmodel = "isolated-peer"\nprompt = "{prompt}"\n'
            + ('protocol = "sglang"\n' if chat else "")
        )
        monkeypatch.setenv("RADLOOP_INFERENCE_CONFIG", str(config))
        with (
            running(0, True, api_only=True) as (base, w),
            httpx.Client(base_url=base, trust_env=False) as transport,
        ):
            assert transport.get("/openapi.json").json() == schema()
            assert set(routes()) == set().union(*(m.handlers for m in modules))
            api = Client(transport)
            doctor = api.login("doc", database)
            nurse = api.login("nurse", database)
            manager = api.login("manager", database)
            contact = person()
            record = doctor.post("/patients", contact)
            pid = record["id"]
            patient = api.patient(contact["name"], contact["phone"])
            bind_patient(doctor, patient, record, contact)
            t = target(doctor, pid)
            ledger(doctor, t)
            v = add_report(doctor, pid, t)
            (f,) = until(lambda: findings(doctor, pid), w)
            assert f["kind"] == "MISSING"
            assert records == [sample("schedule")]
            assert any(
                row["route"].endswith(f["id"])
                for row in doctor.get("/dashboard")["todos"]
            )
            path = "/audit-findings/" + f["id"]
            (e,) = doctor.get(path + "/evidence")
            assert e["documentVersionId"] == v
            assert (
                sample("schedule")["documents"][0]["text"][e["start"] : e["end"]]
                == e["quote"]
            )
            proposal = plan(pid, t["id"], v)
            proposal["period"]["month"] = "2026-10"
            r = doctor.post(
                path + "/registration",
                version(
                    f,
                    plan=proposal,
                    comment="核实测试原件后登记",
                    nurseId=nurse.get("/auth/me")["id"],
                    publish=True,
                ),
            )
            url = "/rounds/" + r["id"]
            (assignment,) = nurse.get("/assignment-inbox")
            nurse.post(
                "/followup-tasks/" + assignment["id"] + "/accept", version(assignment)
            )
            current = patient.get(url)
            pub = current["published"]["id"]
            patient.post(url + "/acknowledgements", version(current, publicationId=pub))
            monitor = manager.get("/system/monitor")
            services = monitor["services"]
            assert all(
                row["status"] == "ONLINE"
                for row in services
                if row["name"] != "推理服务"
            )
            service = next(row for row in services if row["name"] == "推理服务")
            assert monitor["activity"]["sent"] == monitor["activity"]["responses"] == 1
            assert monitor["activity"]["modelReplies"] == 0
            if chat:
                assert monitor["configuration"]["modelStatus"] == "UNVERIFIED"
                assert service["status"] == "DEGRADED"
                assert service["description"] == "SGLang 协议 · 服务标识未核实"
            else:
                assert service["status"] == "ONLINE"
                assert service["description"] == "HTTP 契约提供方 · 健康 · 最近推理成功"
            session = patient.token
            previous_origin = base
            port = urlsplit(previous_origin).port
        with (
            running(port, True, api_only=True) as (base, w),
            httpx.Client(base_url=base, trust_env=False) as transport,
        ):
            assert base == previous_origin
            api = Client(transport)
            doctor = api.login("doc", database)
            nurse = api.login("nurse", database)
            assert doctor.get(path)["status"] == "RESOLVED"
            assert nurse.get(url)["task"]["id"] == assignment["id"]
            current = Client(transport, session).get(url)
            assert (
                current["published"]["id"] == pub and current["published"]["receivedAt"]
            )

            def finished():
                with Session(engine()) as db:
                    job = db.scalar(select(Job).where(Job.patient_id == pid))
                    return job if job.status == "SUCCEEDED" else None

            job = until(finished, w)
            assert job.metadata_snapshot == {
                "provider": "http",
                "protocol": protocol,
                "model": "isolated-peer",
                "prompt": prompt,
                "contract": "1.0",
            }
            assert job.mapping == {"d1": v}
            with Session(engine()) as db:
                attempts = list(
                    db.scalars(select(Attempt).where(Attempt.job_id == job.id))
                )
                assert all(
                    a.elapsed_ms >= 0 and a.wait_ms >= 0 and not a.error
                    for a in attempts
                )
                assert sum(a.stage == "INFER" for a in attempts) == 1
                assert sum(a.stage == "RECONCILE" for a in attempts) >= 2
            assert not findings(doctor, pid) and records == [sample("schedule")]
