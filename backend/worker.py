"""Independent, lease-fenced PostgreSQL worker. Never hold a connection during inference."""

import logging
import os
import signal
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass
from datetime import timedelta
from threading import Event

from sqlalchemy import and_, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from inference.contract import FORMATS
from inference.provider import Config, infer, model_status
from inference.sglang import Transport
from inference.validation import Failure, request, validate

from .db import engine, ready
from .models.base import now, uid
from .models.identity import Settings
from .models.work import Attempt, Heartbeat, Job, Result
from .services.core import get, insert, lock, modify
from .services.inference_input import fresh
from .services.jobs import finish_attempt


@dataclass(frozen=True)
class Lease:
    job_id: str
    token: str
    stage: str
    patient_id: str
    payload: dict
    mapping: dict


def heartbeat(config, worker_id):
    status = None
    if config.protocol == "sglang":
        with Session(engine()) as db:
            enabled = get(db, Settings, "site").data["aiEnabled"]
        if enabled:
            status = model_status(config)
    with Session(engine()) as db, db.begin():
        stmt = pg_insert(Heartbeat).values(
            id=worker_id,
            config_key=config.fingerprint(),
            provider=config.provider,
            model_status=status,
        )
        db.execute(
            stmt.on_conflict_do_update(
                index_elements=["id"],
                set_={
                    "updated_at": now(),
                    "version": Heartbeat.version + 1,
                    "model_status": status,
                },
            )
        )


_SKIPPED = object()


def claim(config, worker_id, *, lease_seconds=None):
    # Release each obsolete row before looking for another one.
    for _ in range(32):
        item = _claim(config, worker_id, lease_seconds)
        if item is not _SKIPPED:
            return item
    return None


def _claim(config, worker_id, lease_seconds):
    if config.provider == "off":
        return
    with Session(engine()) as db, db.begin():
        lock(db, "authorization", shared=True)
        if not get(db, Settings, "site").data["aiEnabled"]:
            return
        at = now()
        j = db.scalar(
            select(Job)
            .where(
                # Local reconciliation never sends the original to an adapter.
                # A compatible worker can finish it after the provider changes.
                Job.metadata_snapshot["contract"].as_string().in_(tuple(FORMATS)),
                or_(Job.config_key == config.fingerprint(), Job.stage == "RECONCILE"),
                or_(
                    and_(Job.status == "QUEUED", Job.available_at <= at),
                    and_(Job.status == "RUNNING", Job.lease_until <= at),
                ),
            )
            .order_by(Job.available_at, Job.id)
            .with_for_update(skip_locked=True)
            .limit(1)
        )
        if not j:
            return
        if j.status == "RUNNING":
            finish_attempt(db, j, "LEASE_EXPIRED")
            j.failures += 1
            if j.failures > config.retries:
                modify(
                    j,
                    status="FAILED",
                    last_error="LEASE_EXPIRED",
                    finished_at=at,
                    lease_token=None,
                    lease_until=None,
                )
                return _SKIPPED
        if not fresh(db, j):
            modify(
                j,
                status="CANCELLED",
                last_error="STALE_INPUT",
                finished_at=at,
                lease_token=None,
                lease_until=None,
            )
            return _SKIPPED
        attempt = insert(
            db,
            Attempt,
            job_id=j.id,
            worker=worker_id,
            stage=j.stage,
            wait_ms=max(0, int((at - j.available_at).total_seconds() * 1000)),
        )
        modify(
            j,
            status="RUNNING",
            lease_token=attempt.id,
            lease_until=at
            + timedelta(
                seconds=lease_seconds
                if lease_seconds is not None
                else config.timeout + 10
            ),
        )
        return Lease(j.id, attempt.id, j.stage, j.patient_id, j.payload, j.mapping)


def commit(
    config, lease, *, result=None, error=None, reconciler=None, observation=None
):
    from .services.issue_history import supersede_candidates
    from .services.reconciliation import reconcile

    with Session(engine()) as db, db.begin():
        lock(db, "authorization", shared=True)
        lock(db, "patient/" + lease.patient_id)
        j = db.get(Job, lease.job_id, with_for_update=True)
        # If the lease changed while waiting for the HTTP peer, the old attempt
        # can still report its own traffic. It cannot change the active result.
        if observation is not None and lease.stage == "INFER":
            attempt = db.get(Attempt, lease.token, with_for_update=True)
            if attempt and attempt.job_id == lease.job_id and attempt.transport is None:
                modify(attempt, transport=asdict(observation))
        if not (
            j
            and j.status == "RUNNING"
            and j.lease_token == lease.token
            and j.lease_until > now()
            and j.mapping == lease.mapping
            and j.payload == lease.payload
            and j.stage == lease.stage
            and j.metadata_snapshot["contract"] in FORMATS
            and j.metadata_snapshot["contract"] == lease.payload.get("schemaVersion")
            and (j.stage == "RECONCILE" or j.config_key == config.fingerprint())
        ):
            return False
        changes = {"lease_token": None, "lease_until": None}
        if not get(db, Settings, "site").data["aiEnabled"] or not fresh(db, j):
            at = finish_attempt(db, j, "STALE_INPUT")
            modify(
                j,
                **changes,
                status="CANCELLED",
                last_error="STALE_INPUT",
                finished_at=at,
            )
            return False
        if error:
            at = finish_attempt(db, j, error.code)
            failures = j.failures + 1
            again = error.retryable and failures <= config.retries
            modify(
                j,
                **changes,
                status="QUEUED" if again else "FAILED",
                last_error=error.code,
                failures=failures,
                finished_at=None if again else at,
                available_at=at + timedelta(seconds=min(30, 2 ** (failures - 1))),
            )
            return True
        if lease.stage == "INFER":
            import json

            req = request(json.dumps(j.payload).encode())
            checked = validate(req, result.result.model_dump_json().encode())
            validated = checked.model_dump(mode="json")
            supersede_candidates(db, j, validated)
            insert(db, Result, job_id=j.id, validated=validated)
            at = finish_attempt(db, j)
            modify(
                j,
                **changes,
                stage="RECONCILE",
                status="QUEUED",
                available_at=at,
                failures=0,
                last_error=None,
            )
        else:
            (reconciler or reconcile)(db, j)
            at = finish_attempt(db, j)
            modify(
                j,
                **changes,
                status="SUCCEEDED",
                finished_at=at,
                last_error=None,
                failures=0,
            )
        return True


def step(config, worker_id, *, provider=None, reconciler=None):
    import json

    lease = claim(config, worker_id)
    if not lease:
        return False
    observation = (
        Transport()
        if lease.stage == "INFER" and config.provider == "http" and provider is None
        else None
    )
    try:
        result = None
        if lease.stage == "INFER":
            req = request(json.dumps(lease.payload).encode())
            result = infer(req, config, provider=provider, observation=observation)
        commit(
            config, lease, result=result, reconciler=reconciler, observation=observation
        )
    except Failure as e:
        commit(config, lease, error=e, observation=observation)
    # The lease and retry budget must also cover unknown provider or reconciliation failures.
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).error(
            "Worker %s failure %s", lease.stage, type(exc).__name__
        )
        commit(
            config,
            lease,
            error=Failure(lease.stage + "_ERROR", True),
            observation=observation,
        )
    return True


def main():
    if not ready():
        raise RuntimeError("Database migration mismatch")
    config = Config.read(os.getenv("RADLOOP_INFERENCE_CONFIG"))
    name = uid()
    stop = Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: stop.set())

    def consume():
        while not stop.is_set():
            if not step(config, name):
                stop.wait(0.3)

    heartbeat(config, name)
    with ThreadPoolExecutor(config.concurrency) as pool:
        threads = [pool.submit(consume) for _ in range(config.concurrency)]
        try:
            while not stop.wait(4):
                for t in threads:
                    if t.done():
                        t.result()
                heartbeat(config, name)
        finally:
            stop.set()


if __name__ == "__main__":
    main()
