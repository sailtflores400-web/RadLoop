import secrets

from backend.contracts import routes


def test_auth(api, database, admin, doctor):
    assert doctor.get("/auth/me")["role"] == "DOCTOR"
    assert admin.get("/auth/me")["role"] == "ADMIN"
    api.get("/auth/me", status=401)
    doctor.get("/users", status=403)
    users = admin.get("/users")["items"]
    assert users and all("password" not in str(row).lower() for row in users)
    doctor.post("/auth/logout")
    doctor.get("/auth/me", status=401)
    assert api.api.get("/ready").status_code == 200
    assert len(routes()) == 145


def test_otp(api):
    phone = "139" + str(secrets.randbelow(10**8)).zfill(8)
    code = api.post("/auth/codes", {"phone": phone})["demoCode"]
    api.post("/auth/codes", {"phone": phone}, status=429)
    for _ in range(5):
        api.post(
            "/auth/register",
            {
                "name": "虚构",
                "phone": phone,
                "code": "000000" if code != "000000" else "111111",
            },
            status=422,
        )
    api.post(
        "/auth/register", {"name": "虚构", "phone": phone, "code": code}, status=429
    )


def test_register_first_and_revocation(doctor, api, admin, database):
    from .conftest import bind_patient, get_record, person

    data = person()
    p = api.patient(data["name"], data["phone"])
    assert p.get("/auth/me")["patientId"] is None
    r = get_record(doctor, data)
    doctor.post("/patients", data, status=409)
    path = "/patients/" + r["id"]
    p.get(path, status=403)
    admin.get(path, status=403)
    docb = api.login("docb", database)
    docb.get(path, status=403)
    assert not docb.get("/patients")["total"]
    other = api.patient(data["name"], person()["phone"])
    t = doctor.post(path + "/binding-tickets", {"expectedVersion": r["version"]})
    payload = {"name": data["name"], "number": data["number"], "code": t["code"]}
    other.post("/patient-bindings", payload, status=422)
    bind_patient(doctor, p, t, data)
    p.post("/patient-bindings", payload, status=403)
    assert p.get(path)["notes"] == ""
    other.get(path, status=403)
    doctor.post(
        path + "/binding-revocations",
        {"expectedVersion": doctor.get(path)["version"], "reason": "本人要求"},
    )
    p.get(path, status=401)
    assert p.api.get("/openapi.json").status_code == 200


def test_create_first_self_unbind(bound):
    pid, p = bound
    who = p.get("/auth/me")
    assert who["patientId"] == pid
    p.post(
        "/patient-bindings/unbind",
        {"reason": "解除", "expectedVersion": who["version"]},
    )
    p.get("/auth/me", status=401)


def test_binding_ticket_cannot_be_reissued_by_reusing_a_key(doctor, api):
    from sqlalchemy import select
    from sqlalchemy.orm import Session

    from backend.db import engine
    from backend.models.identity import Binding, Command

    from .conftest import get_record, person

    contact = person()
    record = get_record(doctor, contact)
    path = "/patients/" + record["id"] + "/binding-tickets"
    payload = {"expectedVersion": record["version"]}
    key = secrets.token_hex(16)
    ticket = doctor.post(path, payload, key=key)
    attempt = doctor.post(
        path, {"expectedVersion": ticket["version"]}, key=key, status=409
    )
    assert attempt["code"] == "IDEMPOTENCY_CONFLICT"
    retry = doctor.post(path, payload, key=key, status=409)
    assert retry["code"] == "ONE_TIME_RESPONSE"
    with Session(engine()) as db:
        rows = list(db.scalars(select(Binding)))
        assert len(rows) == 1 and rows[0].revoked_at is None
        saved = list(db.scalars(select(Command)))
        assert all("code" not in row.response for row in saved)
    p = api.patient(contact["name"], contact["phone"])
    p.post(
        "/patient-bindings",
        {"name": contact["name"], "number": contact["number"], "code": ticket["code"]},
    )


def test_binding_replay_is_scoped_to_current_association(doctor, api):
    from .conftest import get_record, person

    contact = person()
    record = get_record(doctor, contact)
    p = api.patient(contact["name"], contact["phone"])
    path = "/patients/" + record["id"]
    body = {"name": contact["name"], "number": contact["number"]}
    ticket = doctor.post(
        path + "/binding-tickets", {"expectedVersion": record["version"]}
    )
    bind = "/patient-bindings"
    key = secrets.token_hex(16)
    first = dict(body, code=ticket["code"])
    receipt = p.post(bind, first, key=key)
    assert p.post(bind, first, key=key) == receipt
    changed = dict(body, code=secrets.token_urlsafe(12))
    assert p.post(bind, changed, key=key, status=409)["code"] == "IDEMPOTENCY_CONFLICT"
    revoked = doctor.post(
        path + "/binding-revocations",
        {"expectedVersion": doctor.get(path)["version"], "reason": "解除后重核"},
    )
    p.post(bind, first, key=key, status=401)
    phone = contact["phone"]
    from .conftest import Client

    code = api.post("/auth/codes", {"phone": phone})["demoCode"]
    p = Client(
        api.api,
        api.post("/auth/login", {"method": "SMS", "phone": phone, "code": code})[
            "token"
        ],
    )
    p.post(bind, first, key=key, status=403)
    ticket = doctor.post(
        path + "/binding-tickets", {"expectedVersion": revoked["version"]}
    )
    later = p.post(bind, dict(body, code=ticket["code"]))
    assert later["id"] != receipt["id"]
    p.post(bind, first, key=key, status=403)


def test_staff_secret_commands_have_salted_receipts(admin, api):
    from sqlalchemy import select
    from sqlalchemy.orm import Session

    from backend.db import engine
    from backend.models.identity import Command

    from .test_access import account

    employee = {
        "departmentId": account(admin, "doc")["departmentId"],
        "name": "虚构账号",
        "account": "staff_" + secrets.token_hex(5),
        "phone": None,
        "roles": ["NURSE"],
        "password": secrets.token_urlsafe(16),
    }

    def check(url, body):
        key = secrets.token_hex(16)
        item = admin.post(url, body, key=key)
        assert admin.post(url, body, key=key) == item
        changed = dict(body, password=secrets.token_urlsafe(16))
        conflict = admin.post(url, changed, key=key, status=409)
        assert conflict["code"] == "IDEMPOTENCY_CONFLICT"
        return item

    created = check("/users", employee)
    secret = secrets.token_urlsafe(16)
    check(
        "/users/" + created["id"] + "/reset-password",
        {"expectedVersion": created["version"], "password": secret},
    )
    employee_api = api.login(employee["account"], secret)
    change = {
        "expectedVersion": employee_api.get("/auth/me")["version"],
        "currentPassword": secret,
        "newPassword": secrets.token_urlsafe(16),
    }
    key = secrets.token_hex(16)
    url = "/auth/change-password"
    assert employee_api.post(url, change, key=key) == employee_api.post(
        url, change, key=key
    )
    with Session(engine()) as db:
        receipts = list(db.scalars(select(Command)))
        assert len(receipts) == 3
        assert all(row.fingerprint.startswith("$argon2id$") for row in receipts)
        assert all("password" not in str(row.response).lower() for row in receipts)
