import json
from concurrent.futures import ThreadPoolExecutor

from .test_records import sign, target


def plan(pid, tid, vid=None):
    return {
        "patientId": pid,
        "targetId": tid,
        "targetLabel": "右肺上叶结节",
        "caseId": None,
        "exam": "胸部 CT",
        "period": {"precision": "MONTH", "month": "2026-09"},
        "requirements": "核对原目标",
        "sourceVersionId": vid,
    }


def version(row, **kwargs):
    return dict(expectedVersion=row["version"], **kwargs)


def register(doc, r, **kw):
    return doc.post(
        "/followup-tasks",
        version(r, roundId=r["id"], planId=r["plan"]["id"], comment="经人工核实"),
        **kw,
    )


def setup(doctor, pid, nurse, *, publish=True, accept=True):
    obj = target(doctor, pid)
    d = sign(doctor, pid, obj["id"])
    v = doctor.get("/reports/" + d["id"])["current"]["id"]
    r = doctor.post("/followup-plans", {"plan": plan(pid, obj["id"], v)})
    path = "/rounds/" + r["id"]
    t = register(doctor, doctor.get(path))
    task = "/followup-tasks/" + t["id"]
    t = doctor.post(task + "/assign", version(t, nurseId=nurse.get("/auth/me")["id"]))
    if publish:
        doctor.post(path + "/publications", version(doctor.get(path)))
    if accept:
        nurse.post(task + "/accept", version(t))
    return path, task


def test_draft_and_publication(doctor, nurse, bound):
    pid, p = bound
    t = target(doctor, pid)
    b = plan(pid, t["id"])
    r = doctor.post("/followup-plans/drafts", {"plan": b})
    url = "/rounds/" + r["id"]
    p.get(url, status=403)
    r = doctor.request("PATCH", url + "/draft", version(r, plan=b))
    r = doctor.post(url + "/plan-confirmation", version(r, comment="核实"))
    doctor.post(url + "/publications", version(r), status=409)
    t = register(doctor, doctor.get(url))
    assert not doctor.get(url)["task"]["appointment"]
    r = doctor.post(url + "/publications", version(doctor.get(url)))
    first = p.get(url)
    ack = version(first, publicationId=first["published"]["id"])
    p.post(url + "/acknowledgements", ack)
    r = doctor.post(url + "/withdraw", version(doctor.get(url), reason="核实"))
    p.get(url, status=403)
    assert doctor.get(url)["task"]["id"] == t["id"]
    r = doctor.post(url + "/publications", version(r))
    second = p.get(url)
    assert not second["published"]["receivedAt"]
    p.post(
        url + "/acknowledgements",
        version(second, publicationId=ack["publicationId"]),
        status=409,
    )
    assert doctor.get(url)["publications"][1]["receivedAt"]
    doctor.post(
        url + "/cancellation",
        version(
            r, reason="调整", booking="无", materials="无", handover="无", feedback="无"
        ),
    )
    p.get(url, status=403)
    assert doctor.get(url)["task"]["status"] == "CANCELLED"


def test_manual_source_review_stays_with_doctor(doctor, nurse, bound):
    pid, patient = bound
    obj = target(doctor, pid)
    d = sign(doctor, pid, obj["id"])
    vid = doctor.get("/reports/" + d["id"])["currentVersionId"]
    internal = "查阅台账，排除转录的旧安排，仅保留新建议。"
    b = plan(pid, obj["id"], vid)
    r = doctor.post("/followup-plans", {"plan": b, "comment": internal})
    url = "/rounds/" + r["id"]
    t = register(doctor, doctor.get(url))
    task = "/followup-tasks/" + t["id"]
    t = doctor.post(task + "/assign", version(t, nurseId=nurse.get("/auth/me")["id"]))
    doctor.post(url + "/publications", version(doctor.get(url)))
    nurse.post(task + "/accept", version(t))
    assert any(
        d["comment"] == internal and d["evidenceIds"] == [vid]
        for d in doctor.get(url)["reviews"]
    )
    for viewer in (patient, nurse):
        detail = viewer.get(url)
        assert detail["plan"]["requirements"] == b["requirements"]
        assert internal not in str(detail) and "sources" not in detail


def test_handover(doctor, nurse, bound, api, database):
    pid, patient = bound
    url, task = setup(doctor, pid, nurse, accept=False)
    second = api.login("nurseb", database)
    inbox = nurse.get("/assignment-inbox")
    assert "右肺" not in json.dumps(inbox, ensure_ascii=False)
    assert not nurse.get("/followup-tasks", body={"patientId": pid})["items"]
    nurse.get(url, status=403)
    nurse.get("/patients/" + pid, status=403)
    t = next(row for row in inbox if row["id"] == task.split("/")[-1])
    with ThreadPoolExecutor(2) as pool:

        def accept(i):
            return api.api.post(
                "/api/v1" + task + "/accept",
                json=version(t),
                headers={
                    "Authorization": "Bearer " + nurse.token,
                    "Idempotency-Key": "concurrent" + str(i),
                },
            )

        assert sorted(r.status_code for r in pool.map(accept, range(2))) == [200, 409]
    for act in ("reject", "cancel", "accept"):
        nurse_id = second.get("/auth/me")["id"]
        h = nurse.post(
            "/handover-requests",
            version(
                nurse.get(task),
                taskId=t["id"],
                toId=nurse_id,
                reason="交班",
                done="右肺隐私",
                remaining="内部资料",
            ),
        )
        assert "右肺" not in json.dumps(
            second.get("/handover-requests"), ensure_ascii=False
        )
        second.get(url, status=403)
        (nurse if act == "cancel" else second).post(
            "/handover-requests/" + h["id"] + "/" + act,
            version(h, **({"reason": "拒绝"} if act == "reject" else {})),
        )
    nurse.get(url, status=403)
    assert second.get(url)["task"]["ownerId"] == nurse_id
    for member in (second, doctor):
        events = member.get(url)["timeline"]
        assert [e["actor"] for e in events if e["title"] == "护士已签收"] == [
            "虚构甲护士"
        ]
        (change,) = [e for e in events if e["title"] == "交接已接收"]
        assert change["actor"] == "虚构乙护士" and "虚构甲护士" in change["description"]
        assert "右肺隐私" not in str(events) and "内部资料" not in str(events)
    public = patient.get(url)["timeline"]
    assert "虚构甲护士" not in str(public) and "交接" not in str(public)
