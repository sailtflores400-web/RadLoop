import os
import secrets

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from backend.api import create_app
from backend.bootstrap import initialize
from backend.db import ROOT, engine, ready
from inference.provider import Config as ProviderConfig
from scripts.isolate import postgres


@pytest.fixture(scope="session")
def template_database():
    old = dict(os.environ)
    with postgres() as url:
        os.environ.update(
            RADLOOP_DATABASE_URL=url, RADLOOP_ISOLATED="1", RADLOOP_TEST_RAISE="1"
        )
        os.environ.pop("RADLOOP_INFERENCE_CONFIG", None)
        engine.cache_clear()
        config = Config(str(ROOT / "alembic.ini"))
        command.upgrade(config, "0001")
        assert not ready()
        from backend.models.identity import Department
        from backend.services.core import insert

        with Session(engine()) as db, db.begin():
            d = insert(db, Department, name="迁移保留科", code="UPGRADE")
            preserved = d.id
        command.upgrade(config, "head")
        assert ready()
        with Session(engine()) as db:
            assert db.get(Department, preserved).name == "迁移保留科"
        command.check(config)
        password = secrets.token_urlsafe(18)
        initialize(
            [
                (name, label, role, password, designation)
                for name, label, role, designation in [
                    ("manager", "虚构管理员", "ADMIN", ""),
                    ("doc", "虚构甲医生", "DOCTOR", "manager"),
                    ("docb", "虚构乙医生", "DOCTOR", "manager"),
                    ("nurse", "虚构甲护士", "NURSE", "duty"),
                    ("nurseb", "虚构乙护士", "NURSE", "duty"),
                ]
            ]
        )
        try:
            engine().dispose()
            yield password, url
        finally:
            engine().dispose()
            engine.cache_clear()
            os.environ.clear()
            os.environ.update(old)


@pytest.fixture
def database(template_database):
    """Give each exercise its own isolated database with only the bootstrap accounts."""
    import psycopg
    from psycopg import sql
    from sqlalchemy.engine import make_url

    password, url = template_database
    name = "exercise_" + secrets.token_hex(8)
    template = make_url(url)
    system = template.set(
        database="postgres", drivername="postgresql"
    ).render_as_string(hide_password=False)
    with psycopg.connect(system, autocommit=True) as control:
        control.execute(
            sql.SQL("CREATE DATABASE {} TEMPLATE radloop_test").format(
                sql.Identifier(name)
            )
        )
        os.environ["RADLOOP_DATABASE_URL"] = template.set(
            database=name
        ).render_as_string(hide_password=False)
        engine.cache_clear()
        try:
            yield password
        finally:
            engine().dispose()
            engine.cache_clear()
            os.environ["RADLOOP_DATABASE_URL"] = url
            control.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(name)))


class Client:
    def __init__(self, api, token=None):
        self.api = api
        self.token = token

    def request(self, method, path, body=None, *, status=200, key=None, files=None):
        headers = {"Idempotency-Key": key or secrets.token_hex(16)}
        if self.token:
            headers["Authorization"] = "Bearer " + self.token
        opts = (
            {"params": body}
            if method == "GET"
            else {"files": files}
            if files
            else {"json": body or {}}
        )
        response = self.api.request(method, "/api/v1" + path, headers=headers, **opts)
        result = response.json()
        assert status == response.status_code, (
            path,
            response.status_code,
            result.get("code"),
            result.get("message"),
        )
        if response.status_code == 200:
            SUCCESSES.add((method, path))
        return result["data"] if status == 200 else result

    def get(self, path, **kwargs):
        return self.request("GET", path, **kwargs)

    def post(self, path, body=None, **kwargs):
        return self.request("POST", path, body, **kwargs)

    def login(self, name, password):
        return Client(
            self.api,
            self.post(
                "/auth/login",
                {"method": "PASSWORD", "account": name, "password": password},
            )["token"],
        )

    def patient(self, name, phone):
        code = self.post("/auth/codes", {"phone": phone})["demoCode"]
        return Client(
            self.api,
            self.post("/auth/register", {"name": name, "phone": phone, "code": code})[
                "token"
            ],
        )


@pytest.fixture
def api(database):
    with TestClient(create_app()) as http:
        yield Client(http)


@pytest.fixture
def doctor(api, database):
    return api.login("doc", database)


@pytest.fixture
def admin(api, database):
    return api.login("manager", database)


def person():
    return {
        "number": "F-" + secrets.token_hex(6),
        "name": "虚构林女士",
        "phone": "139" + str(secrets.randbelow(10**8)).zfill(8),
        "age": 45,
        "sex": "女",
        "allergies": "",
        "notes": "仅限虚构",
    }


def get_record(doctor, contact):
    return doctor.post("/patients", contact)


def bind_patient(doctor, patient, record, contact):
    ticket = doctor.post(
        "/patients/" + record["id"] + "/binding-tickets",
        {"expectedVersion": record["version"]},
    )
    patient.post(
        "/patient-bindings",
        {"name": contact["name"], "number": contact["number"], "code": ticket["code"]},
    )


@pytest.fixture
def bound(doctor, api):
    contact = person()
    r = get_record(doctor, contact)
    patient = api.patient(contact["name"], contact["phone"])
    bind_patient(doctor, patient, r, contact)
    return r["id"], patient


@pytest.fixture
def nurse(api, database):
    return api.login("nurse", database)


@pytest.fixture
def ai(database):
    with TestClient(create_app(ProviderConfig(provider="fixture"))) as client:
        yield Client(client).login("doc", database)


# Only operation names are printed. IDs and request bodies never enter the report.
SUCCESSES = set()


def pytest_addoption(parser):
    parser.addoption(
        "--api-coverage",
        action="store_true",
        help="require real 200 responses for every published API operation",
    )


def pytest_sessionfinish(session, exitstatus):
    import re

    from backend.contracts import routes

    if not session.config.getoption("--api-coverage", default=False):
        return
    missing = []
    for operation, (method, path, _) in routes().items():
        pattern = path.replace("{id}", r"[a-zA-Z0-9_-]+")
        if not any(m == method and re.fullmatch(pattern, p) for m, p in SUCCESSES):
            missing.append(operation)
    print(
        f"HTTP · verified success {len(routes()) - len(missing)}/{len(routes())} real operations"
    )
    if missing:
        print("Missing operations ·", ", ".join(sorted(missing)))
        if not exitstatus:
            session.exitstatus = pytest.ExitCode.TESTS_FAILED
