"""Protect the contents of a page as well as what it needs to read."""

from contextlib import contextmanager
from datetime import datetime
from zoneinfo import ZoneInfo

from sqlalchemy import event

from backend.db import engine

from .conftest import get_record, person
from .test_case_basis import sheet
from .test_manual import submit
from .test_plans import plan, setup, version
from .test_records import sign, target


@contextmanager
def reads():
    statements = []

    def capture(conn, cursor, sql, params, context, many):
        if sql.lstrip().startswith("SELECT"):
            statements.append(sql)

    event.listen(engine(), "before_cursor_execute", capture)
    try:
        yield statements
    finally:
        event.remove(engine(), "before_cursor_execute", capture)


def test_todos_match_dashboard_without_loading_case_text(doctor, bound):
    pid, _ = bound
    t = target(doctor, pid)
    doctor.post("/case-sheets", sheet(pid, dict(t, label="右肺上叶结节")))
    doctor.post("/followup-plans", {"plan": plan(pid, t["id"])})
    expected = doctor.get("/dashboard")["todos"]
    assert any(item["title"] == "登记任务" for item in expected)
    with reads() as statements:
        page = doctor.get("/todos", body={"pageSize": 1})
    assert page["items"] == expected[:1] and page["total"] == len(expected)
    assert doctor.get("/todos", body={"kind": "安排"})["items"] == [
        item for item in expected if item["kind"] == "安排"
    ]
    assert not any(
        "case_version.data" in s or "audit.created_at" in s for s in statements
    )


def test_parallel_receipts_and_doctor_tasks_disambiguate_equal_target_labels(
    doctor, nurse, bound
):
    pid, p = bound
    first, _ = setup(doctor, pid, nurse)
    second, _ = setup(doctor, pid, nurse)
    a, b = p.get(first), p.get(second)
    assert a["target"]["label"] == b["target"]["label"]
    assert a["sequence"] == b["sequence"] and a["plan"]["exam"] == b["plan"]["exam"]
    for row in (a, b):
        todo = next(
            t for t in p.get("/dashboard")["todos"] if t["route"].endswith(row["id"])
        )
        assert row["target"]["identifier"] in todo["detail"]
    p.post(first + "/acknowledgements", version(a, publicationId=a["published"]["id"]))
    (remaining,) = p.get("/dashboard")["todos"]
    assert remaining["route"].endswith(b["id"])
    assert not p.get(second)["published"]["receivedAt"]
    for url in (first, second):
        doctor.post(url + "/withdraw", version(doctor.get(url), reason="核对安排"))
    tasks = [t for t in doctor.get("/todos")["items"] if t["title"] == "待发布安排"]
    assert len(tasks) == 2
    for row in (a, b):
        item = next(t for t in tasks if t["route"].endswith(row["id"]))
        assert row["target"]["identifier"] in item["detail"]
    assert not p.get("/dashboard")["rounds"]


def test_patient_receipt_lists_do_not_load_internal_report_text(doctor, nurse, bound):
    pid, p = bound
    first, _ = setup(doctor, pid, nurse)
    submit(nurse, first, "护士代交，正文仅供院内核对。")
    with reads() as statements:
        assert p.get("/dashboard")["rounds"][0]["materialReceipt"] == "PENDING_CHECK"
    assert not any(
        "report_version.content" in s or "report.check_note" in s for s in statements
    )
    second, _ = setup(doctor, pid, nurse)
    submit(nurse, second, "第二轮任务的另一份代交原件。")
    with reads() as batch:
        tasks = p.get("/dashboard")["rounds"]
    assert len(tasks) == 2
    assert all(t["materialReceipt"] == "PENDING_CHECK" for t in tasks)
    assert len(batch) == len(statements)
    with reads() as listing:
        assert len(p.get("/rounds")["items"]) == 2
    assert not any(
        "report_version.content" in s or "report.check_note" in s for s in listing
    )


def test_log_paging_masks_payload_and_preserves_authorized_search(
    doctor, api, database, admin
):
    other = api.login("docb", database)
    for user in (doctor, other, doctor, doctor):
        get_record(user, person())
    path = "/audit-logs"
    clinical = {"kind": "CLINICAL"}
    all_items = admin.get(path, body=clinical)["items"]
    mine = doctor.get(path, body=clinical)["items"]
    assert len(all_items) == 4 and mine == [all_items[i] for i in (0, 1, 3)]
    with reads() as statements:
        part = admin.get(path, body=dict(clinical, page=2, pageSize=2))
    assert part == {"page": 2, "pageSize": 2, "total": 4, "items": all_items[2:]}
    assert admin.get(path, body=dict(clinical, page=4, pageSize=2)) == dict(
        part, page=4, items=[]
    )
    entry = mine[0]
    assert "建档" in entry["action"] and entry["actor"].startswith("DOCTOR-")
    assert entry["details"].startswith("事务变更 ")
    day = datetime.fromisoformat(entry["createdAt"]).astimezone(
        ZoneInfo("Asia/Shanghai")
    )
    date = day.date().isoformat()
    assert entry in admin.get(path, body={"from": date, "to": date})["items"]
    for keyword in ("建档", entry["actor"].lower(), entry["requestId"].upper()):
        assert entry in admin.get(path, body={"keyword": keyword})["items"]
    assert not other.get(path, body={"keyword": entry["requestId"]})["items"]
    assert not admin.get(path, body={"keyword": "%"})["items"]
    queries = [s for s in statements if "FROM audit" in s]
    assert any("LIMIT" in s for s in queries)
    assert not any("audit.reason" in s for s in queries)


def test_doctor_report_list_assembles_only_the_requested_page(doctor, bound):
    pid, patient = bound
    t = target(doctor, pid)
    docs = [
        sign(doctor, pid, t["id"], f"虚构第{i}份原文", code=f"PAGE-{i}")
        for i in range(4)
    ]
    with reads() as statements:
        result = doctor.get(
            "/reports", body={"page": 2, "pageSize": 1, "keyword": "page-"}
        )
    assert result["total"] == 4
    assert result["items"] == [doctor.get("/reports/" + docs[2]["id"])]
    assert not patient.get("/reports")["items"]
    assert sum("report_version.content" in s for s in statements) == 1
    with reads() as empty:
        assert not doctor.get("/documents", body={"page": 8, "pageSize": 1})["items"]
    assert not any("report_version.content" in s for s in empty)
