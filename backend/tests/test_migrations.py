"""Upgrade populated early Phase 2 schema, only in a disposable exercise database."""

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from backend.api import create_app
from backend.db import ROOT, engine, ready

from .conftest import Client, bind_patient, get_record, person
from .test_plans import setup, version


def test_incremental_retains_decision_publication_and_owner(database):
    assert engine().url.database.startswith("exercise_")
    with TestClient(create_app()) as http:
        api = Client(http)
        doctor = api.login("doc", database)
        nurse = api.login("nurse", database)
        data = person()
        r = get_record(doctor, data)
        p = api.patient(data["name"], data["phone"])
        bind_patient(doctor, p, r, data)
        url, task = setup(doctor, r["id"], nurse, accept=False)
        released = p.get(url)
        p.post(
            url + "/acknowledgements",
            version(released, publicationId=released["published"]["id"]),
        )
        before = doctor.get(url)
        token = doctor.token
        pid = p.token
    config = Config(str(ROOT / "alembic.ini"))
    command.downgrade(config, "0002")
    assert not ready()
    with (
        pytest.raises(RuntimeError, match="Database migration mismatch"),
        TestClient(create_app()),
    ):
        pytest.fail("migration check bypassed")
    command.upgrade(config, "head")
    command.check(config)
    assert ready()
    with TestClient(create_app()) as http:
        doctor = Client(http, token)
        after = doctor.get(url)
        assert before["reviews"] == after["reviews"] and before["plan"] == after["plan"]
        assert (
            after["task"]["requiresCoordination"]
            and after["task"]["assignedId"] == before["task"]["assignedId"]
        )
        assert (
            Client(http, pid).get(url)["published"]["receivedAt"]
            == before["published"]["receivedAt"]
        )
        nurse = Client(http).login("nurse", database)
        (inbox,) = nurse.get("/assignment-inbox")
        nurse.post(task + "/accept", version(inbox))
        assert nurse.get(url)["task"]["status"] == "IN_PROGRESS"


def test_observation_upgrade_never_invents_historical_requests(database):
    from sqlalchemy import select
    from sqlalchemy.orm import Session

    from backend.models.work import Attempt, Heartbeat, Result
    from backend.worker import heartbeat

    from .test_inference import CONFIG, add_report, drain, record

    assert engine().url.database.startswith("exercise_")
    with TestClient(create_app(CONFIG)) as http:
        doc = Client(http).login("doc", database)
        pid, target = record(doc)
        add_report(doc, pid, target)
        heartbeat(CONFIG, "old-worker")
        drain()
    with Session(engine()) as db:
        attempt_ids = set(db.scalars(select(Attempt.id)))
        assert len(attempt_ids) == 2
        original = db.scalar(select(Result.validated))
        assert original["status"] == "located"
    migration = Config(str(ROOT / "alembic.ini"))
    command.downgrade(migration, "0008")
    assert not ready()
    command.upgrade(migration, "head")
    command.check(migration)
    assert ready()
    with Session(engine()) as db:
        assert {
            a.id: a.transport for a in db.scalars(select(Attempt))
        } == dict.fromkeys(attempt_ids)
        assert db.scalar(select(Heartbeat)).model_status is None
        assert db.scalar(select(Result.validated)) == original


def test_0008_business_history_through_upgrade_and_recovery(database):
    """Read every persisted field, including links and audit, across both upgrades."""
    from sqlalchemy import text

    assert engine().url.database.startswith("exercise_")
    migration = Config(str(ROOT / "alembic.ini"))
    with TestClient(create_app()) as http:
        client = Client(http)
        doctor = client.login("doc", database)
        nurse = client.login("nurse", database)
        data = person()
        record = get_record(doctor, data)
        patient = client.patient(data["name"], data["phone"])
        bind_patient(doctor, patient, record, data)
        url, _ = setup(doctor, record["id"], nurse)
        current = patient.get(url)
        patient.post(
            url + "/acknowledgements",
            version(current, publicationId=current["published"]["id"]),
        )
        received = patient.get(url)["published"]["receivedAt"]
        assert received

    def snapshot(revision):
        with engine().connect() as db:
            assert (
                db.scalar(text("SELECT version_num FROM alembic_version")) == revision
            )
            return {
                name: db.execute(text(f"SELECT * FROM {name} ORDER BY id")).all()
                for name in (
                    "report_version",
                    "followup_round",
                    "plan_version",
                    "execution_task",
                    "clinical_decision",
                    "responsibility",
                    "publication",
                    "receipt",
                    "audit",
                )
            }

    history = snapshot("0010")
    assert all(history.values())
    print("populated", {key: len(value) for key, value in history.items()})
    # The disposable fixture starts at head. 0009 only adds nullable telemetry.
    for _ in range(2):
        command.downgrade(migration, "0008")
        assert not ready() and snapshot("0008") == history
        command.upgrade(migration, "0009")
        assert not ready() and snapshot("0009") == history
        command.upgrade(migration, "head")
        assert ready() and snapshot("0010") == history
        command.check(migration)

    with TestClient(create_app()) as http:
        assert (
            Client(http, patient.token).get(url)["published"]["receivedAt"] == received
        )
        assert Client(http, nurse.token).get(url)["task"]["status"] == "IN_PROGRESS"
