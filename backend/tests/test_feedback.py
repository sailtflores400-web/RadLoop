"""A published round can be discussed even before acceptance and after completion."""

from .test_manual import completion, deliver, submit, verify
from .test_plans import setup, version


def pending(user):
    return [
        t["id"].split("-")[0]
        for t in user.get("/dashboard")["todos"]
        if (t["kind"], t["title"])
        in {("患者反馈", "反馈待回复"), ("待回复", "患者反馈")}
    ]


def test_unaccepted_feedback_has_owner_without_disclosing_to_assignee(
    doctor,
    nurse,
    bound,
    api,
    database,
):
    pid, patient = bound
    other = api.login("docb", database)
    url, task = setup(doctor, pid, nurse, publish=False, accept=False)
    before = doctor.get(task)
    body = {"taskId": before["id"], "content": "签收前的虚构患者问题"}
    patient.post("/feedback", body, status=403)
    doctor.post(url + "/publications", version(doctor.get(url)))
    asked = patient.post("/feedback", body)
    assert pending(doctor) == [asked["id"]] and not pending(other)
    for outsider in (other, nurse):
        assert body["content"] not in str(outsider.get("/feedback"))
        assert body["content"] not in str(outsider.get("/dashboard"))
        outsider.post(
            "/feedback/" + asked["id"] + "/replies",
            version(asked, content="越权"),
            status=403,
        )
    assert doctor.get(task)["version"] == before["version"]
    nurse.post(task + "/accept", version(before))
    assert not pending(doctor) and pending(nurse) == [asked["id"]]
    shared = nurse.post(
        "/feedback/" + asked["id"] + "/escalate", version(asked, comment="仅内部可见")
    )
    assert pending(doctor) == [asked["id"]] and not pending(nurse)
    answered = doctor.post(
        "/feedback/" + asked["id"] + "/replies", version(shared, content="已核实原件")
    )
    assert not pending(doctor)  # The reply queue is distinct from follow-up.
    assert any(
        t["id"].startswith(asked["id"]) and t["title"] == "反馈待核实"
        for t in doctor.get("/dashboard")["todos"]
    )
    doctor.post(
        "/feedback/" + asked["id"] + "/replies",
        version(answered, content="已复查，无需再提交", resolve=True),
    )
    assert not any(
        t["id"].startswith(asked["id"]) for t in doctor.get("/dashboard")["todos"]
    )
    assert "仅内部可见" not in str(patient.get("/feedback"))
    assert "已核实原件" in str(patient.get("/feedback"))


def test_completed_feedback_goes_only_to_current_doctor(doctor, nurse, bound):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    text = "右肺上叶结节与原片对照稳定。"
    vid = deliver(nurse, url, task, submit(p, url, text))
    verify(doctor, url, vid, text)
    doctor.post(url + "/completion-reviews", completion(doctor.get(url), vid))
    closed = doctor.get(url)
    ended = doctor.get(task)
    asked = p.post(
        "/feedback", {"taskId": ended["id"], "content": "完成后核实复查记录"}
    )
    assert pending(doctor) == [asked["id"]]
    assert not pending(nurse) and not nurse.get("/feedback")["items"]
    nurse.post(
        "/feedback/" + asked["id"] + "/replies",
        version(asked, content="越权"),
        status=403,
    )
    doctor.post(
        "/feedback/" + asked["id"] + "/replies", version(asked, content="原记录保留")
    )
    assert "原记录保留" in str(p.get("/feedback"))
    assert doctor.get(url)["version"] == closed["version"]
    assert doctor.get(task) == ended and ended["status"] == "COMPLETED"
