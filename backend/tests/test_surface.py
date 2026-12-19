"""Exercise actual role-visible list schemas, including deeply nested dashboard projections."""

from backend.contracts import routes
from backend.services.dispatch import HANDLERS, modules

from .test_inference import add_report, drain, ledger, record
from .test_manual import submit
from .test_plans import setup, version


def test_all_list_endpoints(doctor, nurse, admin, bound, ai, database):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    t = nurse.get(task)
    p.post("/feedback", {"taskId": t["id"], "content": "虚构反馈"})
    nurse.post(
        "/contacts",
        version(nurse.get(task), taskId=t["id"], kind="PHONE", content="电话记录"),
    )
    submit(p, url, "虚构复查结果")
    unknown, target = record(ai)
    ledger(ai, target)
    add_report(ai, unknown, target)
    drain()
    available = {
        op: path
        for op, (method, path, _) in routes().items()
        if method == "GET" and "{" not in path
    }
    covered = set()
    for client in (doctor, nurse, p, admin):
        me = client.get("/auth/me")
        grants = set(me["permissions"])
        for op, path in available.items():
            spec = routes()[op][2]
            role = me["role"]
            any_of = spec.get("x-additional-any-of-by-role", {}).get(role)
            readable = role in spec["x-roles"] and (
                spec["x-permission"] == "session" or spec["x-permission"] in grants
            )
            if any_of and not set(any_of).intersection(grants):
                readable = False
            client.get(path, status=200 if readable else 403)
            if readable:
                covered.add(op)
    assert covered == set(available)
    assert len(routes()) == sum(len(m.handlers) for m in modules)
    assert set(HANDLERS) == set(routes())


def test_accurate_operational_views(doctor, nurse, admin, bound):
    pid, p = bound
    _url, task = setup(doctor, pid, nurse)
    task_id = nurse.get(task)["id"]
    p.post("/feedback", {"taskId": task_id, "content": "虚构患者提出问题"})
    nurse.post(
        "/contacts",
        version(nurse.get(task), taskId=task_id, kind="PHONE", content="已电话联系"),
    )
    data = nurse.get("/nurse-assistant")
    assert data["drafts"][0]["task"]["id"] == task_id
    assert not data["enabled"] and "联系" in data["drafts"][0]["done"]
    assert len(nurse.get("/contacts")["items"]) == 1
    overview = admin.get("/dashboard")
    assert overview["taskStats"] == [{"label": "IN_PROGRESS", "value": 1}]
    assert pid not in str(overview) and "右肺" not in str(overview)
