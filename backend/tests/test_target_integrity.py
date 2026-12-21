"""T3/4: independent attribution on shared materials and reviewed quote history."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import Decision

from .test_inference import findings, ledger
from .test_manual import completion, deliver, submit, verify
from .test_plans import plan, register, setup, version
from .test_records import sign, target


def correct(doc, d, text, tids):
    return doc.post(
        "/documents/" + d["id"] + "/corrections",
        version(d, content=text, reason="原件更正", targetIds=tids),
    )


def test_shared_exam_two_targets(doctor, bound, nurse):
    pid, p = bound
    right, task = setup(doctor, pid, nurse)
    t = target(doctor, pid, "左肺下叶结节")
    b = plan(pid, t["id"])
    r = doctor.post("/followup-plans", {"plan": dict(b, targetLabel="左肺下叶结节")})
    left = "/rounds/" + r["id"]
    added = register(doctor, doctor.get(left))
    second = "/followup-tasks/" + added["id"]
    assigned = doctor.post(
        second + "/assign", version(added, nurseId=nurse.get("/auth/me")["id"])
    )
    doctor.post(left + "/publications", version(doctor.get(left)))
    nurse.post(second + "/accept", version(assigned))
    positive = "左肺下叶结节已评价，大小稳定。"
    negative = "右肺上叶结节本次未评价。"
    doc = submit(p, right, positive + negative)
    vid = deliver(nurse, right, task, doc)
    doctor.post(
        left + "/report-links",
        version(doctor.get(left), reportVersionId=vid, comment="同次检查分别核实"),
    )
    nurse.post(
        second + "/submit-review",
        version(nurse.get(second), reportVersionIds=[vid], comment="左侧材料已核验"),
    )
    first = doctor.get(right)
    verify(doctor, right, vid, negative, start=len(positive), status=409)
    verify(doctor, left, vid, positive)
    doctor.post(left + "/completion-reviews", completion(doctor.get(left), vid))
    assert doctor.get(right)["version"] == first["version"]
    assert doctor.get(right)["task"]["status"] == "PENDING_REVIEW"
    assert p.get(left)["result"]
    r2 = doctor.get(doc)
    correct(doctor, r2, positive + "右肺上叶结节需补证。", [first["targetId"]])
    assert p.get(left)["result"] and not p.get(left)["resultUnderReview"]
    assert doctor.get(right)["task"]["status"] == "IN_PROGRESS"
    correct(
        doctor, doctor.get(doc), "左肺下叶结节结论调整。右肺上叶结节需补证。", [t["id"]]
    )
    assert p.get(left)["resultUnderReview"] and not p.get(left)["result"]


def test_unscoped_amendment_can_reverse_a_preserved_quote(doctor, bound, nurse):
    pid, patient = bound
    url, task = setup(doctor, pid, nurse)
    original = "右肺上叶结节与原片比较无变化。"
    path = submit(patient, url, original)
    vid = deliver(nurse, url, task, path)
    verify(doctor, url, vid, original)
    doctor.post(url + "/completion-reviews", completion(doctor.get(url), vid))
    correct(doctor, doctor.get(path), original + "附记：撤销前述右肺上叶结节评价。", [])
    assert patient.get(url)["resultUnderReview"] and not patient.get(url)["result"]
    (issue,) = findings(doctor, pid)
    assert vid in issue["versionIds"] and doctor.get(url)["status"] == "COMPLETED"
    todo = next(
        x for x in doctor.get("/todos")["items"] if x["route"].endswith(issue["id"])
    )
    assert doctor.get(path)["code"] + " · V2" in todo["detail"]
    assert doctor.get(url)["target"]["identifier"] in todo["detail"]
    assert "撤销前述" not in todo["detail"]


def test_recommendation_alone_is_not_evaluation(doctor, bound, nurse):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    line = "建议 2027 年 3 月复查胸部 CT，对照右肺上叶结节。"
    doc = submit(p, url, "右肺上叶结节本次未评价。\n" + line)
    vid = deliver(nurse, url, task, doc)
    verify(doctor, url, vid, line, start=len("右肺上叶结节本次未评价。\n"), status=409)
    doctor.post(
        url + "/completion-reviews", completion(doctor.get(url), vid), status=409
    )
    assert not p.get(url)["result"]


def test_review_rechecks_ledger(doctor, bound, nurse):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    line = "右肺上叶结节与上次对照稳定。"
    path = submit(p, url, line)
    vid = deliver(nurse, url, task, path)
    verify(doctor, url, vid, line)
    before = doctor.get(url)
    assert before["verification"]["current"]
    assert before["verification"]["reviewId"] == before["reviews"][0]["id"]
    cites = {c["versionId"]: c for c in before["verification"]["citations"]}
    assert cites[vid]["quote"] == line and cites[vid]["start"] == 0
    (source,) = before["sources"]
    assert cites[source["id"]]["quote"] == source["content"]
    for actor in (p, nurse):
        assert not {"targetRounds", "verification", "sources"} & actor.get(url).keys()
        actor.get(path, body={"includeReview": "1"}, status=403)
    (t,) = doctor.get("/followup-targets", body={"patientId": pid})["items"]
    ledger(doctor, t, "PARTIAL")
    assert doctor.get(url)["verification"] == dict(
        before["verification"], current=False
    )
    doctor.post(url + "/completion-reviews", completion(before, vid), status=409)
    assert not p.get(url)["result"]
    verify(doctor, url, vid, line)
    assert doctor.get(url)["verification"]["current"]
    doctor.post(url + "/completion-reviews", completion(doctor.get(url), vid))
    assert not doctor.get(url)["verification"]["current"]
    with Session(engine()) as db:
        result = db.scalar(
            select(Decision).where(Decision.decision == "CONFIRM_COMPLETE")
        )
        assert result.snapshot["facts"]["ledger"]["status"] == "PARTIAL"
        assert result.snapshot["facts"]["task"]["id"] == before["task"]["id"]


def test_correct_closed_anchor_and_repeat(doctor, bound, nurse):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    line = "右肺上叶结节与上次对照稳定。"
    vid = deliver(nurse, url, task, submit(p, url, line))
    verify(doctor, url, vid, line)
    doctor.post(url + "/completion-reviews", completion(doctor.get(url), vid))
    root = next(d for d in doctor.get("/documents")["items"] if d["kind"] == "ORIGINAL")
    correct(doctor, root, "原目标对照结论已更正。", [])
    assert doctor.get(url)["resultUnderReview"]
    (item,) = findings(doctor, pid)
    correct(doctor, doctor.get("/reports/" + root["id"]), "再次更正原始结论。", [])
    doctor.post(
        "/audit-findings/" + item["id"] + "/confirm",
        version(item, comment="过期复核"),
        status=409,
    )
    assert not p.get(url)["result"]
    (newest,) = findings(doctor, pid)
    assert newest["id"] != item["id"]
    path = "/audit-findings/" + newest["id"]
    detail = doctor.get(path)
    assert any(
        d["current"]["content"] == "再次更正原始结论。" for d in detail["reports"]
    )
    doctor.post(
        path + "/correction-reviews",
        version(
            newest,
            roundVersion=detail["round"]["version"],
            versionIds=detail["versionIds"],
            comment="已复核修订内容",
            result="与原片重新核对后修订的公开结论",
        ),
    )
    assert p.get(url)["result"] == "与原片重新核对后修订的公开结论"
    assert not p.get(url)["resultUnderReview"]
    assert doctor.get(url)["task"]["status"] == "COMPLETED"
    with Session(engine()) as db:
        decisions = list(
            db.scalars(select(Decision).where(Decision.decision == "CONFIRM_COMPLETE"))
        )
        assert len(decisions) == 1 and decisions[0].comment == "本轮虚构结论，已复核。"


def test_plan_source_cannot_cross_explicit_target(doctor, bound):
    pid, _ = bound
    t = target(doctor, pid)
    other = target(doctor, pid, "左肺下叶结节")
    d = sign(doctor, pid, other["id"], "建议复查左肺下叶结节。")
    vid = doctor.get("/reports/" + d["id"])["current"]["id"]
    b = plan(pid, t["id"], vid)
    for suffix in ("", "/drafts"):
        doctor.post("/followup-plans" + suffix, {"plan": b}, status=422)
    assert doctor.get("/rounds")["total"] == 0


def test_unlinked_source_naming_only_a_more_specific_target(doctor, bound):
    pid, _ = bound
    t = target(doctor, pid)
    target(doctor, pid, "右肺上叶结节乙")
    d = sign(doctor, pid, None, "建议复查右肺上叶结节乙。")
    vid = doctor.get("/reports/" + d["id"])["current"]["id"]
    for suffix in ("", "/drafts"):
        doctor.post(
            "/followup-plans" + suffix, {"plan": plan(pid, t["id"], vid)}, status=422
        )
    assert doctor.get("/rounds")["total"] == 0


def test_manual_attribution_of_unlinked_anchor(doctor, bound, nurse):
    pid, p = bound
    t = target(doctor, pid)
    anchor = "建议复查右肺上叶结节。"
    d = sign(doctor, pid, None, anchor + "另记录左肺下叶结节。")
    source = doctor.get("/reports/" + d["id"])["current"]["id"]
    r = doctor.post("/followup-plans", {"plan": plan(pid, t["id"], source)})
    url = "/rounds/" + r["id"]
    task = register(doctor, doctor.get(url))
    path = "/followup-tasks/" + task["id"]
    assigned = doctor.post(
        path + "/assign", version(task, nurseId=nurse.get("/auth/me")["id"])
    )
    doctor.post(url + "/publications", version(doctor.get(url)))
    nurse.post(path + "/accept", version(assigned))
    line = "右肺上叶结节与上次对照稳定。"
    vid = deliver(nurse, url, path, submit(p, url, line))
    verify(doctor, url, vid, line, anchor="另记录左肺下叶结节。", status=422)
    verify(doctor, url, vid, line, anchor=anchor)
    doctor.post(url + "/completion-reviews", completion(doctor.get(url), vid))
    assert p.get(url)["result"]


def test_scope_excludes_only_truly_unchanged_evidence(doctor, bound, nurse):
    pid, patient = bound
    url, task = setup(doctor, pid, nurse)
    other = target(doctor, pid, "左肺下叶结节")
    original = "右肺上叶结节与原片比较无变化。"
    path = submit(patient, url, original + "左肺下叶结节较前增大。")
    vid = deliver(nurse, url, task, path)
    verify(doctor, url, vid, original)
    doctor.post(url + "/completion-reviews", completion(doctor.get(url), vid))
    correct(
        doctor, doctor.get(path), original + "左肺下叶结节本次未评价。", [other["id"]]
    )
    assert patient.get(url)["result"]
    correct(
        doctor,
        doctor.get(path),
        original + "左肺下叶结节本次未评价。撤回右肺上叶结节的比较结论。",
        [other["id"]],
    )
    current = patient.get(url)
    assert current["resultUnderReview"] and not current["result"]
    (issue,) = findings(doctor, pid)
    assert "已结案" in issue["summary"] and vid in issue["versionIds"]


def test_new_ambiguous_target_after_verification_requires_review(doctor, nurse, bound):
    pid, patient = bound
    url, task = setup(doctor, pid, nurse)
    text = "右肺上叶结节较前稳定。"
    vid = deliver(nurse, url, task, submit(patient, url, text))
    verify(doctor, url, vid, text)
    target(doctor, pid, "右肺上叶结节", "另一个定位")
    blocked = doctor.post(
        url + "/completion-reviews", completion(doctor.get(url), vid), status=409
    )
    assert "同部位" in blocked["message"]
    assert not patient.get(url)["result"]
