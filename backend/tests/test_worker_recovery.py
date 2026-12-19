"""T5. Production claim/commit paths; no job rows pre-filled or artificially advanced."""

import json
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.api import create_app
from backend.db import ROOT, engine
from backend.models.work import Attempt, Job, Result
from backend.worker import claim, commit, step
from inference.provider import Config, infer
from inference.tests.replacement import gateway
from inference.validation import request

from .conftest import Client, get_record, person
from .test_inference import (
    CONFIG,
    add_report,
    calls,
    drain,
    findings,
    ledger,
    record,
    sample,
)
from .test_plans import plan, register, version
from .test_target_integrity import correct


def settings(manager, enable):
    old = manager.get("/settings")
    keys = [
        "hospital",
        "contact",
        "sessionMinutes",
        "reminderDays",
        "notifications",
        "maxFileMB",
        "model",
    ]
    return manager.request(
        "PATCH",
        "/settings",
        version(old, aiEnabled=enable, **{k: old[k] for k in keys}),
    )


def test_worker_timeout_then_success(database):
    received = []

    def peer(data):
        received.append(json.loads(data))
        return (
            200,
            (ROOT / "inference/examples/responses/schedule.json").read_bytes(),
            0.18 if len(received) == 1 else 0,
        )

    with gateway(peer) as endpoint:
        config = Config(provider="http", endpoint=endpoint, timeout=0.1, retries=1)
        with TestClient(create_app(config)) as client:
            doc = Client(client).login("doc", database)
            admin = Client(client).login("manager", database)
            pid, t = record(doc)
            ledger(doc, t)
            add_report(doc, pid, t)
            assert step(config, "first")
            job = doc.get("/audit-jobs")["items"][0]
            assert job["status"] == "QUEUED" and "TIMEOUT" in job["errors"][0]
            assert not findings(doc, pid) and not step(config, "too-early")
            assert admin.get("/system/monitor")["services"][-1]["status"] == "OFFLINE"
            time.sleep(1.05)
            drain(config)
            assert len(findings(doc, pid)) == 1 and received == [sample("schedule")] * 2
            with Session(engine()) as db:
                attempts = list(
                    db.scalars(select(Attempt).order_by(Attempt.created_at))
                )
                assert [(a.stage, a.error) for a in attempts] == [
                    ("INFER", "TIMEOUT"),
                    ("INFER", None),
                    ("RECONCILE", None),
                ]
                assert all(a.elapsed_ms >= 0 and a.wait_ms >= 0 for a in attempts)


def test_correction_fences_and_retry_preserves_history(ai):
    pid, t = record(ai)
    ledger(ai, t)
    add_report(ai, pid, t)
    lease = claim(CONFIG, "original")
    output = infer(request(json.dumps(lease.payload).encode()), CONFIG)
    d = ai.get("/documents")["items"][0]
    correct(ai, d, "虚构文档，已更正来源。", [t["id"]])
    assert not commit(CONFIG, lease, result=output)
    drain()
    assert not findings(ai, pid)
    with Session(engine()) as db:
        old, new = list(db.scalars(select(Job).order_by(Job.created_at)))
        assert old.status == "CANCELLED" and old.last_error == "STALE_INPUT"
        assert new.status == "FAILED" and new.last_error == "NO_TEST_FIXTURE"
        assert old.mapping != new.mapping and not db.scalar(select(Result))
        assert (
            old.payload["documents"][0]["version"] == 1
            and new.payload["documents"][0]["version"] == 2
        )
    ai.post("/audit-jobs/" + new.id + "/retry", version(new.ref()))
    drain()
    assert calls(pid) == 3 and not findings(ai, pid)


def test_manual_first_then_explicit_rerun(ai):
    pid, t = record(ai)
    ledger(ai, t)
    vid = add_report(ai, pid, t)
    lease = claim(CONFIG, "slow")
    result = infer(request(json.dumps(lease.payload).encode()), CONFIG)
    manual = plan(pid, t["id"], vid)
    manual["period"]["month"] = "2026-10"
    r = ai.post("/followup-plans", {"plan": manual})
    register(ai, ai.get("/rounds/" + r["id"]))
    assert commit(CONFIG, lease, result=result)
    drain()
    assert not findings(ai, pid)
    old = ai.get("/audit-jobs/" + lease.job_id)
    ai.post("/audit-jobs", {"scope": "PATIENT", "patientId": pid})
    drain()
    assert calls(pid) == 1
    ai.post(
        "/audit-jobs/" + lease.job_id + "/rerun", version(old, reason="授权重新提取")
    )
    drain()
    assert calls(pid) == 2 and not findings(ai, pid)
    with Session(engine()) as db:
        assert db.scalar(select(func.count()).select_from(Result)) == 2
        assert db.scalar(select(Job).where(Job.retry_of == lease.job_id))
        assert db.get(Job, lease.job_id).status == "SUCCEEDED"


def test_switch_off_fences_attempt_then_reuses_saved_candidate(ai, database):
    admin = ai.login("manager", database)
    pid, t = record(ai)
    ledger(ai, t)
    add_report(ai, pid, t)
    lease = claim(CONFIG, "extract")
    out = infer(request(json.dumps(lease.payload).encode()), CONFIG)
    assert commit(CONFIG, lease, result=out)
    recon = claim(CONFIG, "reconcile")
    settings(admin, False)
    assert not commit(CONFIG, recon)
    with Session(engine()) as db:
        interrupted = db.get(Attempt, recon.token)
        assert interrupted.finished_at and interrupted.error == "DISABLED"
    assert not step(CONFIG, "off")
    settings(admin, True)
    ai.post("/audit-jobs", {"scope": "PATIENT", "patientId": pid})
    drain()
    assert calls(pid) == 1 and len(findings(ai, pid)) == 1
    with Session(engine()) as db:
        assert db.scalar(select(func.count()).select_from(Result)) == 1


def test_context_change_and_reuse(ai, database):
    from .conftest import bind_patient
    from .test_manual import deliver, submit
    from .test_records import sign

    pid, t = record(ai)
    p = ai.get("/patients/" + pid)
    patient = ai.patient(p["name"], p["phone"])
    bind_patient(ai, patient, p, p)
    nurse = ai.login("nurse", database)
    vid = add_report(ai, pid, t)
    proposal = plan(pid, t["id"], vid)
    proposal["period"]["month"] = "2026-10"
    r = ai.post("/followup-plans", {"plan": proposal})
    url = "/rounds/" + r["id"]
    task = register(ai, ai.get(url))
    path = "/followup-tasks/" + task["id"]
    t1 = ai.post(path + "/assign", version(task, nurseId=nurse.get("/auth/me")["id"]))
    ai.post(url + "/publications", version(ai.get(url)))
    nurse.post(path + "/accept", version(t1))
    raw = sample("evaluation")["documents"][0]
    material = submit(patient, url, raw["text"])
    deliver(nurse, url, path, material)
    drain()
    assert calls(pid) == 2
    future = sign(
        ai,
        pid,
        t["id"],
        content="晚于本次检查的后续材料",
        examDate="2026-11-01",
        signedAt="2026-11-01T12:00:00+08:00",
    )
    later = ai.get("/reports/" + future["id"])["current"]["id"]
    ctx = url + "/comparison"
    ai.post(
        ctx,
        version(ai.get(url), versionId=later, reason="不应使用未来对照"),
        status=422,
    )
    drain()
    prior = calls(pid)
    ai.post(
        ctx,
        version(
            ai.get(url), versionId=vid, reason="确认与一月为同一目标，采用原始对照"
        ),
    )
    received = []

    def answer(payload, config):
        received.append(json.loads(payload))
        output = json.loads(
            (ROOT / "inference/examples/responses/evaluation.json").read_bytes()
        )
        for item in output["candidates"]:
            for quote in item["evidence"]:
                quote["ref"] = "d2"
        return json.dumps(output).encode()

    for _ in range(10):
        if not step(CONFIG, "new-context", provider=answer):
            break
    assert len(received) == 1 and calls(pid) == prior + 1
    assert received[0]["documents"] == [
        sample("schedule")["documents"][0],
        dict(raw, ref="d2"),
    ]
    assert pid not in str(received) and t["id"] not in str(received)
    ledger(ai, t)
    drain()
    assert calls(pid) == prior + 1
    with Session(engine()) as db:
        data = list(
            db.execute(select(Job, Result).join(Result).where(Job.round_id == r["id"]))
        )
        assert len(data) == 2
        assert {len(j.mapping) for j, _ in data} == {1, 2}
        assert len([f for f in findings(ai, pid) if f["kind"] == "INSUFFICIENT"]) == 1


def test_operator_telemetry_omits_patient_and_raw_data(ai, database):
    admin = ai.login("manager", database)
    pid, t = record(ai)
    vid = add_report(ai, pid, t)
    drain()
    (entry,) = admin.get("/audit-jobs")["items"]
    assert entry["doctorId"] == "restricted"
    summary = entry["diagnostics"]
    assert summary["provider"] == "fixture" and summary["contract"] == "1.0"
    assert summary["attempts"] == 2 and summary["stage"] == "RECONCILE"
    assert summary["waitMs"] >= 0 and summary["elapsedMs"] >= 0
    monitor = admin.get("/system/monitor")
    assert (
        monitor["configuration"]["enabled"]
        and not monitor["configuration"]["workerOnline"]
    )
    assert monitor["configuration"]["provider"] == "fixture"
    assert all(
        token not in json.dumps([monitor, entry], ensure_ascii=False)
        for token in [pid, vid, "右肺上叶", "虚构林女士"]
    )
    admin.get("/audit-jobs/" + entry["id"], status=403)
    admin.post(
        "/audit-jobs/" + entry["id"] + "/rerun",
        version(entry, reason="越权"),
        status=403,
    )
    assert ai.get("/audit-jobs/" + entry["id"])["versionIds"] == [vid]


def test_job_date_range_and_active_rerun(ai):
    pid, t = record(ai)
    add_report(ai, pid, t)
    (job,) = ai.get("/audit-jobs")["items"]
    created = datetime.fromisoformat(job["createdAt"]).astimezone(
        ZoneInfo("Asia/Shanghai")
    )
    day = created.date()
    dates = {"from": day.isoformat(), "to": day.isoformat()}
    assert ai.get("/audit-jobs", body=dates)["items"] == [job]
    for key, delta in [("to", -1), ("from", 1)]:
        excluded = {key: (day + timedelta(days=delta)).isoformat()}
        assert not ai.get("/audit-jobs", body=excluded)["total"]
    error = ai.post(
        "/audit-jobs/" + job["id"] + "/rerun",
        version(job, reason="正在处理"),
        status=409,
    )
    assert error["code"] == "STATE_CONFLICT" and "排队中" in error["message"]
    drain()
    assert calls(pid) == 1


def test_unrelated_identifiers_never_queued_or_disclosed(ai):
    from .test_records import sign

    pid, t = record(ai)
    for text in [
        "外院联系人电话 13900000099",
        "电子邮箱 a@example.invalid",
        "姓名：虚构林女士",
    ]:
        sign(ai, pid, t["id"], text)
    with Session(engine()) as db:
        blocked = list(db.scalars(select(Job)))
        assert len(blocked) == 3 and all(
            j.last_error == "IDENTIFIER_IN_TEXT" for j in blocked
        )
        assert all("documents" not in j.payload for j in blocked)
    assert not step(CONFIG, "blocked") and calls(pid) == 0
    assert ai.get("/documents")["total"] == 3


def test_known_identifiers_use_the_same_normalization_as_signed_text(ai):
    from .test_records import sign, target

    data = person()
    data.update(name="虚构Ａ女士", number="Ｆ－１２３４５６")
    pid = get_record(ai, data)["id"]
    t = target(ai, pid)
    for token in [data["name"], "虚构A女士", data["number"], "F-123456"]:
        text = f"{token}，建议复查。"
        report = sign(ai, pid, t["id"], text)
        assert ai.get("/reports/" + report["id"])["current"]["content"] == text
    with Session(engine()) as db:
        jobs = list(db.scalars(select(Job)))
        assert len(jobs) == 4
        assert all(
            j.status == "FAILED" and j.last_error == "IDENTIFIER_IN_TEXT" for j in jobs
        )
        assert all(j.payload == {} for j in jobs)
    assert not step(CONFIG, "blocked") and calls(pid) == 0

    add_report(ai, pid, t)
    drain()
    assert calls(pid) == 1


def test_correction_before_claim_skips_model(ai):
    pid, t = record(ai)
    add_report(ai, pid, t)
    d = ai.get("/documents")["items"][0]
    correct(ai, d, "虚构重新签发版本。", [t["id"]])
    drain()
    with Session(engine()) as db:
        stale, current = list(db.scalars(select(Job).order_by(Job.created_at)))
        assert stale.status == "CANCELLED" and stale.last_error == "STALE_INPUT"
        assert current.status == "FAILED"
    assert calls(pid) == 1


def test_concurrent_rerun_has_one_active_successor(ai):
    from concurrent.futures import ThreadPoolExecutor

    pid, t = record(ai)
    ledger(ai, t)
    add_report(ai, pid, t)
    drain()
    (original,) = ai.get("/audit-jobs")["items"]
    path = "/audit-jobs/" + original["id"] + "/rerun"

    def run(index):
        response = ai.api.post(
            "/api/v1" + path,
            json=version(original, reason="重新提取有效版本"),
            headers={
                "Authorization": "Bearer " + ai.token,
                "Idempotency-Key": "explicit-rerun-" + str(index),
            },
        )
        return response.status_code

    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(run, range(2))) == [200, 409]
    assert ai.get("/audit-jobs")["total"] == 2
    drain()
    assert calls(pid) == 2
    assert len(findings(ai, pid)) == 1


def test_saved_result_survives_provider_change_without_another_inference(ai, database):
    pid, t = record(ai)
    ledger(ai, t)
    add_report(ai, pid, t)
    assert step(CONFIG, "first-provider")
    assert not findings(ai, pid)
    config = Config(provider="fixture", model="replacement")
    with TestClient(create_app(config)) as api:
        doc = Client(api).login("doc", database)
        # Restart after the candidate set commits, before the business comparison.
        assert step(config, "new-worker")
        assert findings(doc, pid)[0]["kind"] == "MISSING"
        ledger(doc, doc.get("/followup-targets")["items"][0], "UNAVAILABLE")
        drain(config)
        assert {f["kind"] for f in findings(doc, pid)} == {"DATA_GAP"}
        assert calls(pid) == 1
        with Session(engine()) as db:
            (job,) = db.scalars(select(Job).where(Job.patient_id == pid))
            assert job.config_key == CONFIG.fingerprint()
            assert job.metadata_snapshot["model"] is None


def test_inference_configuration_switch_needs_explicit_supervisor(ai, database):
    pid, t = record(ai)
    ledger(ai, t)
    add_report(ai, pid, t)
    first = claim(CONFIG, "original", lease_seconds=1.0)
    result = infer(request(json.dumps(first.payload).encode()), CONFIG)
    config = Config(provider="fixture", model="other-provider")
    path = "/audit-jobs/" + first.job_id
    with TestClient(create_app(config)) as api:
        doc = Client(api).login("doc", database)
        admin = Client(api).login("manager", database)
        other = Client(api).login("docb", database)
        current = doc.get(path)
        body = version(current, reason="核实并更换推理配置")
        doc.post(path + "/rerun", body, status=409)
        other.post(path + "/rerun", body, status=403)
        admin.post(path + "/rerun", body, status=403)
        assert not step(config, "cannot-forward-inference")
        time.sleep(1.05)
        assert doc.get(path)["diagnostics"]["canTransfer"]
        new = doc.post(path + "/rerun", body)
        previous = doc.get(path)
        assert previous["status"] == "CANCELLED" and "CONFIG_CHANGED" in str(
            previous["errors"]
        )
        assert not commit(CONFIG, first, result=result)
        assert not step(CONFIG, "obsolete-provider")
        drain(config)
        # A later bulk rescan must reuse the replacement request.
        scan = doc.post("/audit-jobs", {"scope": "PATIENT", "patientId": pid})
        assert scan["jobIds"] == [new["id"]]
        drain(config)
        assert len(findings(doc, pid)) == 1 and calls(pid) == 2
        with Session(engine()) as db:
            assert db.get(Attempt, first.token).error == "CONFIG_CHANGED"
            assert db.get(Job, new["id"]).retry_of == first.job_id
            assert db.scalar(select(func.count()).select_from(Result)) == 1


def test_queued_request_does_not_disclose_text_to_another_provider(ai, database):
    pid, t = record(ai)
    add_report(ai, pid, t)
    config = Config(provider="fixture", model="other-provider")
    with TestClient(create_app(config)) as api:
        doc = Client(api).login("doc", database)
        admin = Client(api).login("manager", database)
        drain(config)
        assert not calls(pid)
        monitor = admin.get("/system/monitor")
        assert {m["label"]: m["value"] for m in monitor["metrics"]}["旧配置待处理"] == 1
        (job,) = doc.get("/audit-jobs")["items"]
        assert job["diagnostics"]["canTransfer"]
        doc.post(
            "/audit-jobs/" + job["id"] + "/rerun",
            version(job, reason="批准改用当前提供方"),
        )
        drain(config)
        assert calls(pid) == 1 and len(findings(doc, pid)) == 1
        assert not step(CONFIG, "retired")
