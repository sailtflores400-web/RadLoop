"""A roster label alone cannot make a disabled or under-authorized user a handler."""

import secrets

import pytest

from .test_access import account
from .test_plans import setup, version


def test_coverage_choices_and_policy_scope_match_writes(admin):
    d = next(d for d in admin.get("/departments")["items"] if d["managerIds"])
    url = "/departments/" + d["id"]
    members = {m["account"]: m for m in admin.get(url + "/members")}
    assert members["nurse"]["coverageRoles"] == ["NURSE"]
    assert members["doc"]["coverageRoles"] == ["DOCTOR"]
    assert members["manager"]["coverageRoles"] == []
    assert all("grants" not in m and "denials" not in m for m in members.values())
    change = version(
        d, **{k: d[k] for k in ("name", "code", "parentId", "managerIds", "dutyIds")}
    )
    for field, person in (("managerIds", "nurse"), ("dutyIds", "doc")):
        invalid = {**change, field: [members[person]["id"]]}
        admin.request("PATCH", url, invalid, status=403)
    change["managerIds"] = [members["docb"]["id"]]
    change["dutyIds"] = [members["nurseb"]["id"]]
    admin.request("PATCH", url, change)
    saved = next(v for v in admin.get("/departments")["items"] if v["id"] == d["id"])
    assert saved["managerIds"] == change["managerIds"]
    assert saved["dutyIds"] == change["dutyIds"]
    policies = admin.get("/permissions")
    for p in policies:
        if p["role"] == "PATIENT":
            continue
        scope = p["scope"] if p["role"] == "ADMIN" else "DEPARTMENT"
        admin.request(
            "PATCH",
            "/permissions/" + p["role"],
            version(p, permissions=p["permissions"], scope=scope),
            status=403,
        )
    assert admin.get("/permissions") == policies


@pytest.mark.parametrize(
    "name,field,queue,key",
    [
        ("docb", "managerIds", "/coordination/tasks", "managedDepartments"),
        ("nurseb", "dutyIds", "/duty-queue", "dutyDepartments"),
    ],
)
def test_ineffective_roster_member(
    doctor, nurse, admin, api, bound, database, name, field, queue, key
):
    pid, _ = bound
    _, task = setup(doctor, pid, nurse, accept=False)
    u = account(admin, name)
    admin.post(
        "/users/" + u["id"] + "/permissions",
        version(u, grants=[], denials=["feedback.manage"], managedDepartments=[]),
    )
    member = api.login(name, database)
    people = admin.get("/departments/" + u["departmentId"] + "/members")
    assert not next(m for m in people if m["id"] == u["id"])["coverageRoles"]
    assert not member.get("/auth/me")[key]
    visible = member.get(queue)
    assert task.split("/")[-1] not in str(visible)
    d = next(
        row
        for row in admin.get("/departments")["items"]
        if row["id"] == u["departmentId"]
    )
    change = version(
        d, **{k: d[k] for k in ("name", "code", "parentId", "managerIds", "dutyIds")}
    )
    change[field] = [u["id"]]
    admin.request("PATCH", "/departments/" + d["id"], change, status=403)
    (pending,) = nurse.get("/assignment-inbox")
    if field == "dutyIds":
        member.post(task + "/duty-reminders", version(pending), status=403)
    else:
        to = account(admin, "nurseb")
        member.post(
            task + "/reassignment",
            version(pending, nurseId=to["id"], reason="无权重派"),
            status=403,
        )
    assert nurse.get("/assignment-inbox") == [pending]


def test_force_change_not_only_available_owner(
    doctor, nurse, admin, api, bound, database
):
    pid, _ = bound
    url, task = setup(doctor, pid, nurse)
    u = account(admin, "nurse")
    admin.post(
        "/users/" + u["id"] + "/reset-password",
        version(u, password=secrets.token_urlsafe(16)),
    )
    nurse.get(url, status=401)
    people = admin.get("/departments/" + u["departmentId"] + "/members")
    assert not next(m for m in people if m["id"] == u["id"])["coverageRoles"]
    backup = api.login("nurseb", database)
    assert backup.get("/duty-queue")["total"] == 1
    (waiting,) = doctor.get("/coordination/tasks")
    assert waiting["id"] == task.split("/")[-1]
    doctor.post(
        task + "/reassignment",
        version(waiting, nurseId=u["id"], reason="无登录能力"),
        status=403,
    )
    assigned = doctor.post(
        task + "/reassignment",
        version(waiting, nurseId=backup.get("/auth/me")["id"], reason="承接"),
    )
    backup.post(task + "/accept", version(assigned))
    assert backup.get(url)["task"]["ownerId"] == backup.get("/auth/me")["id"]


def test_role_revocation_query_count_is_not_per_person(api, admin, doctor, database):
    from sqlalchemy import event

    from backend.db import engine

    from .test_access import employee

    def update():
        role = next(p for p in admin.get("/permissions") if p["role"] == "DOCTOR")
        statements = []

        def capture(conn, cursor, statement, params, context, many):
            if statement.startswith(("SELECT", "UPDATE login_session")):
                statements.append(True)

        event.listen(engine(), "before_cursor_execute", capture)
        try:
            admin.request(
                "PATCH",
                "/permissions/DOCTOR",
                version(role, permissions=role["permissions"], scope=role["scope"]),
            )
        finally:
            event.remove(engine(), "before_cursor_execute", capture)
        return len(statements)

    before = update()
    doctor.get("/auth/me", status=401)
    users = [api.login("doc", database)] + [employee(admin, api) for _ in range(3)]
    after = update()
    for user in users:
        user.get("/dashboard", status=401)
    assert after == before
