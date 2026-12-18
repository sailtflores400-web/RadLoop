"""V4 calendar windows and drill-downs must reflect the same authorized facts."""

from datetime import timedelta

from backend.models.base import now

from .test_case_basis import sheet
from .test_plans import plan, setup, version
from .test_records import target


def test_six_month_case_series_counts_one_currently_published_case(
    api,
    doctor,
    bound,
    database,
    monkeypatch,
):
    pid, _ = bound
    other = api.login("docb", database)
    data = sheet(pid, dict(target(doctor, pid), label="右肺上叶结节"))
    original = doctor.post("/case-sheets", data)
    path = "/case-sheets/" + original["id"]
    doctor.post("/case-sheets", data)

    def counts(who):
        rows = who.get("/dashboard")["caseStats"]
        assert len(rows) == len({v["label"] for v in rows}) == 6
        return [s["value"] for s in rows]

    assert counts(doctor) == [0] * 6
    public = doctor.post(path + "/publish", version(original))
    corrected = doctor.post(
        path + "/corrections", version(public, reason="修订", **data)
    )
    assert counts(doctor) == [0] * 5 + [1]
    assert counts(other) == [0] * 6
    with monkeypatch.context() as clock:
        clock.setattr(
            "backend.services.dashboard.now", lambda: now() + timedelta(days=190)
        )
        assert counts(doctor) == [0] * 6
    doctor.post(path + "/withdraw", version(corrected, reason="撤回"))
    assert counts(doctor) == [0] * 6


def test_task_metrics_count_distinct_work_and_drill_down(doctor, nurse, bound):
    pid, _ = bound
    t = target(doctor, pid)
    doctor.post("/followup-plans/drafts", {"plan": plan(pid, t["id"])})
    finished, _ = setup(doctor, pid, nurse)
    doctor.post(
        finished + "/cancellation",
        version(
            doctor.get(finished),
            reason="取消",
            booking="无",
            materials="无",
            handover="无",
            feedback="无",
        ),
    )
    accepted, task = setup(doctor, pid, nurse)
    waiting, _ = setup(doctor, pid, nurse, accept=False)
    current = nurse.get(task)
    staff = nurse.get("/staff", body={"kind": "NURSE"})["items"]
    other = next(s for s in staff if s["id"] != current["ownerId"])
    nurse.post(
        "/handover-requests",
        version(
            current,
            taskId=current["id"],
            toId=other["id"],
            reason="换班",
            done="签收",
            remaining="联系",
        ),
    )
    data = doctor.get("/dashboard")
    m = {i["label"]: i for i in data["metrics"]}
    assert m["医生待办"]["value"] == len(data["todos"]) == doctor.get("/todos")["total"]
    assert m["未关闭计划"]["value"] == 3
    assert m["执行中"]["value"] == 1
    assert m["有效执行任务"]["value"] == 2
    linked = doctor.get("/rounds", body={"kind": "LIVE"})
    assert {i["id"] for i in linked["items"]} == {
        doctor.get(path)["id"] for path in [waiting, accepted]
    }
    assert m["有效执行任务"]["route"].endswith("?kind=LIVE")
    assert nurse.get("/dashboard")["metrics"][1]["route"].endswith(
        "?status=IN_PROGRESS"
    )


def test_midnight_monitor_keeps_chronology_and_provider_boundary(
    ai,
    database,
    admin,
    monkeypatch,
):
    from .conftest import Client
    from .test_inference import add_report, drain, record

    manager = Client(ai.api).login("manager", database)
    pid, t = record(ai)
    add_report(ai, pid, t)
    # Real inference and reconciliation, 23:58 CST. Read the chart at 00:02.
    tick = (now() + timedelta(days=1)).replace(hour=15, minute=58, second=40)
    monkeypatch.setattr("backend.worker.now", lambda: tick)
    monkeypatch.setattr("backend.services.jobs.now", lambda: tick)
    monkeypatch.setattr("backend.services.operations.now", lambda: tick)
    drain()
    tick += timedelta(minutes=4)
    chart = manager.get("/system/monitor")["throughput"]
    assert len(chart) == 15
    assert chart[0]["label"] == "23:48" and chart[-1]["label"] == "00:02"
    assert [v for v in chart if v["value"]] == [{"label": "23:58", "value": 1}]
    off = admin.get("/system/monitor")
    assert not off["throughput"] and not off["latency"]
