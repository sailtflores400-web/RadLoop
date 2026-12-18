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
