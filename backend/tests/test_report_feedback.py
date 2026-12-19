"""The current signed version can progress before it produces a work item."""

import json

from backend.worker import claim, commit, step
from inference.provider import infer
from inference.validation import request

from .test_inference import CONFIG, add_report, calls, consult, drain, findings, record
from .test_read_projections import reads
from .test_records import sign
from .test_target_integrity import correct


def checks(doc):
    return doc.get("/todos", body={"includeReportChecks": "1"})["reportChecks"]


def test_signed_report_progress_is_not_a_todo(ai, api, database, admin):
    pid, t = record(ai)
    vid = add_report(ai, pid, t)
    assert "reportChecks" not in ai.get("/todos")
    assert not ai.get("/todos")["total"]
    (entry,) = checks(ai)
    assert entry["state"] == "QUEUED" and entry["versionId"] == vid
    assert entry["pendingCount"] == 0 and entry["jobId"]
    assert not checks(api.login("docb", database))
    admin.get("/todos", body={"includeReportChecks": "1"}, status=403)
    lease = claim(CONFIG, "observe")
    assert checks(ai)[0]["state"] == "ANALYZING"
    result = infer(request(json.dumps(lease.payload).encode()), CONFIG)
    assert commit(CONFIG, lease, result=result)
    assert checks(ai)[0]["state"] == "CHECKING" and not ai.get("/todos")["total"]
    drain()
    (issue,) = findings(ai, pid)
    (done,) = checks(ai)
    assert done["state"] == "CHECKED" and done["pendingCount"] == 1
    assert done["jobId"] == entry["jobId"] and done["findingId"] == issue["id"]
    assert ai.get("/todos")["total"] == 1 and calls(pid) == 1


def test_consultation_never_overwrites_parent_progress(ai):
    pid, t = record(ai)
    parent = add_report(ai, pid, t)
    drain()
    with reads() as single:
        original = checks(ai)[0]
    child = consult(ai, pid, t, parent)
    with reads() as batch:
        rows = {c["versionId"]: c for c in checks(ai)}
    assert len(batch) == len(single)
    assert all(
        "report_version.content" not in q and "inference_job.payload" not in q
        for q in batch
    )
    assert rows[parent]["jobId"] == original["jobId"] != rows[child]["jobId"]
    assert rows[child]["state"] == "QUEUED"
    drain()
    assert all(c["state"] == "CHECKED" for c in checks(ai)) and calls(pid) == 2


def test_empty_failed_and_corrected_reports_stay_distinct(ai):
    pid, t = record(ai)
    first = sign(ai, pid, t["id"], "虚构报告仅记录。", code="E1")
    assert step(
        CONFIG,
        "empty",
        provider=lambda *_: (
            b'{"kind":"schedule","schemaVersion":"1.0","candidates":[]}'
        ),
    )
    drain()
    assert checks(ai)[0]["state"] == "EMPTY"
    sign(ai, pid, t["id"], "不同的虚构报告。", code="E2")
    drain()
    rows = {c["code"]: c for c in checks(ai)}
    assert rows["E2"]["state"] == "FAILED" and rows["E1"]["state"] == "EMPTY"
    assert not ai.get("/todos")["total"]
    d = ai.get("/reports/" + first["id"])
    correct(ai, d, "虚构修订，需重新分析。", [t["id"]])
    (current,) = [c for c in checks(ai) if c["code"] == "E1"]
    assert current["version"] == 2 and current["state"] == "QUEUED"
    assert current["jobId"] != rows["E1"]["jobId"]
    assert current["versionId"] != rows["E1"]["versionId"]


def test_disabled_inference_has_no_phantom_job(doctor):
    pid, t = record(doctor)
    add_report(doctor, pid, t)
    (entry,) = checks(doctor)
    assert entry["state"] == "DISABLED" and entry["jobId"] is None
    assert calls(pid) == 0


def test_recent_progress_bounded_independent_of_todo_filter(ai):
    pid, t = record(ai)
    for i in range(6):
        sign(ai, pid, t["id"], f"虚构报告第{i}份。", code=f"F{i}")
    data = ai.get(
        "/todos", body={"includeReportChecks": "1", "keyword": "不匹配", "pageSize": 1}
    )
    assert data["total"] == 0 and not data["items"]
    assert [r["code"] for r in data["reportChecks"]] == ["F5", "F4", "F3", "F2", "F1"]
    assert calls(pid) == 0
