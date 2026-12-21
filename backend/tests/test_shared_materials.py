"""One examination may support two targets. Evidence follow-up stays with its own round."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.base import now
from backend.models.clinical import Link, Report
from backend.models.execution import Task

from .test_manual import completion, deliver, submit, verify
from .test_plans import plan, register, setup, version
from .test_records import target
from .test_target_integrity import correct


def pair(doctor, nurse, bound, text="右肺上叶结节本次未评价。左肺下叶结节本次未评价。"):
    pid, p = bound
    right, task = setup(doctor, pid, nurse)
    t = target(doctor, pid, "左肺下叶结节")
    r = doctor.post(
        "/followup-plans",
        {"plan": dict(plan(pid, t["id"]), targetLabel="左肺下叶结节")},
    )
    left = "/rounds/" + r["id"]
    added = register(doctor, doctor.get(left))
    other = "/followup-tasks/" + added["id"]
    assigned = doctor.post(
        other + "/assign", version(added, nurseId=nurse.get("/auth/me")["id"])
    )
    doctor.post(left + "/publications", version(doctor.get(left)))
    nurse.post(other + "/accept", version(assigned))
    parent = submit(p, right, text)
    vid = deliver(nurse, right, task, parent)
    return p, right, task, left, other, vid


def test_shared_parent_supports_independent_supplements(doctor, nurse, bound):
    p, right, task, left, other, vid = pair(doctor, nurse, bound)
    assert p.get(right)["materialReceipt"] == "VERIFIED"
    assert p.get(left)["materialReceipt"] == "NONE"
    doctor.post(
        left + "/report-links",
        version(doctor.get(left), reportVersionId=vid, comment="共享同次检查"),
    )
    assert p.get(left)["materialReceipt"] == "VERIFIED"
    for path in [right, left]:
        doctor.post(
            path + "/supplement-requests",
            version(doctor.get(path), reportVersionId=vid, reason="请补充对应目标评价"),
        )
    right_doc = submit(
        p,
        right,
        "右肺上叶结节与原片对照稳定。",
        vid,
        signed_at="2026-09-13T11:30:00+08:00",
    )
    assert p.get(left)["task"]["needsSupplement"]
    assert p.get(left)["materialReceipt"] == "VERIFIED"
    assert p.get(right)["materialReceipt"] == "PENDING_CHECK"
    assert not p.get(right)["task"]["needsSupplement"]
    positive = "左肺下叶结节与原片对照稳定。"
    left_doc = submit(p, left, positive, vid, signed_at="2026-09-13T11:30:00+08:00")
    sid = deliver(nurse, left, other, left_doc)
    verify(doctor, left, sid, positive)
    doctor.post(left + "/completion-reviews", completion(doctor.get(left), sid))
    assert p.get(left)["result"] and not p.get(right)["result"]
    assert p.get(left)["materialReceipt"] == "VERIFIED"
    assert p.get(right)["materialReceipt"] == "PENDING_CHECK"
    assert nurse.get(task)["status"] == "IN_PROGRESS"
    assert doctor.get(right_doc)["status"] == "PENDING_CHECK"
    assert sid not in str(doctor.get(right))
    with Session(engine()) as db:
        assert (
            len(
                {
                    r.examination_id
                    for r in db.scalars(
                        select(Report).where(Report.kind.in_(["RECHECK", "SUPPLEMENT"]))
                    )
                }
            )
            == 1
        )
        assert len(list(db.scalars(select(Link)))) == 1


def test_proxy_receipt_does_not_release_internal_materials(doctor, nurse, bound):
    pid, patient = bound
    url, task = setup(doctor, pid, nurse)
    assert patient.get(url)["materialReceipt"] == "NONE"
    text = "护士代交的院内原文，仅限医护核实。"
    path = submit(nurse, url, text)
    internal = nurse.get(path)
    fid = internal["files"][0]["id"]
    vid = internal["current"]["id"]
    patient.get(path, status=403)
    patient.get("/files/" + fid, status=403)
    assert "materialReceipt" not in doctor.get(url)
    assert "materialReceipt" not in nurse.get(url)

    def check(expected):
        detail = patient.get(url)
        assert not detail["reports"] and not detail["result"]
        for row in (
            detail,
            patient.get("/rounds")["items"][0],
            patient.get("/dashboard")["rounds"][0],
        ):
            assert row["materialReceipt"] == expected
            for private in (
                text,
                internal["code"],
                internal["id"],
                vid,
                fid,
                "院内核对意见",
            ):
                assert private not in str(row)

    check("PENDING_CHECK")
    nurse.post(
        path + "/checks", version(internal, matches=True, comment="院内核对意见")
    )
    check("VERIFIED")
    withdrawn = doctor.post(
        url + "/withdraw", version(doctor.get(url), reason="重新核实")
    )
    patient.get(url, status=403)
    assert (
        not patient.get("/rounds")["items"] and not patient.get("/dashboard")["rounds"]
    )
    doctor.post(url + "/publications", version(withdrawn))
    check("VERIFIED")
    old = patient.get(url)["task"]
    another = submit(patient, url, "本人另有一份独立材料。")
    assert patient.get(url)["materialReceipt"] == "PENDING_CHECK"
    assert len(patient.get(url)["reports"]) == 1
    assert patient.get(url)["task"]["version"] > old["version"]
    nurse.post(
        task + "/submit-review",
        version(nurse.get(task), reportVersionIds=[vid], comment="缺少新件"),
        status=409,
    )
    nurse.post(
        another + "/checks",
        version(nurse.get(another), matches=True, comment="院内核对意见"),
    )
    assert patient.get(url)["materialReceipt"] == "VERIFIED"
    assert "院内核对意见" not in str(patient.get(url))
    patient.post(
        "/patient-bindings/unbind", version(patient.get("/auth/me"), reason="本人申请")
    )
    patient.get(url, status=401)


def test_correction_expires_only_the_link_to_the_previous_version(doctor, nurse, bound):
    p, right, _, left, _, vid = pair(doctor, nurse, bound)
    doctor.post(
        left + "/report-links",
        version(doctor.get(left), reportVersionId=vid, comment="同次检查"),
    )
    assert p.get(left)["materialReceipt"] == "VERIFIED"
    doc = next(d for d in doctor.get(right)["reports"] if d["current"]["id"] == vid)
    correct(doctor, doc, "院内更正后待重新核对。", [])
    assert p.get(right)["materialReceipt"] == "PENDING_CHECK"
    assert not p.get(right)["reports"]
    assert p.get(left)["materialReceipt"] == "NONE"
    assert p.get(left)["examinedAt"] == p.get(right)["examinedAt"]
    assert "院内更正后" not in str(p.get("/dashboard"))


def test_link_cannot_replace_recorded_exam(doctor, nurse, bound):
    _p, _right, _task, left, other, vid = pair(doctor, nurse, bound)
    nurse.post(
        other + "/examination",
        version(nurse.get(other), date="2026-09-10", hospital="虚构异院"),
    )
    before = doctor.get(left)
    with Session(engine()) as db:
        original = db.get(Task, before["task"]["id"]).examination_id
    doctor.post(
        left + "/report-links",
        version(before, reportVersionId=vid, comment="不应替代已登记检查"),
        status=409,
    )
    assert doctor.get(left) == before
    with Session(engine()) as db:
        assert db.get(Task, before["task"]["id"]).examination_id == original
        assert not db.scalar(select(Link))


def test_parent_correction_does_not_leave_impossible_request(doctor, nurse, bound):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    original = submit(p, url, "右肺上叶结节本次未评价。")
    previous = deliver(nurse, url, task, original)
    doctor.post(
        url + "/supplement-requests",
        version(doctor.get(url), reportVersionId=previous, reason="补充目标评价"),
    )
    correct(doctor, doctor.get(original), "右肺上叶结节仍需补证。", [])
    after = doctor.get(url)
    assert after["requests"][0]["status"] == "SUPERSEDED"
    assert after["requests"][0]["reportVersionId"] == previous
    assert after["task"]["status"] == "IN_PROGRESS"
    current = doctor.get(original)["currentVersionId"]
    assert nurse.get(original)["status"] == "PENDING_CHECK"
    doctor.post(
        url + "/supplement-requests",
        version(after, reportVersionId=current, reason="针对更正后材料补证"),
    )
    doc = submit(
        p, url, "右肺上叶结节与原片对照稳定。", current, signed_at=now().isoformat()
    )
    assert doctor.get(doc)["supplementsVersionId"] == current
    assert doctor.get(url)["requests"][0]["status"] == "SUBMITTED"


def test_cannot_request_supplement_on_replaced_material(doctor, nurse, bound):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    vid = deliver(nurse, url, task, submit(p, url, "右肺上叶结节本次未评价。"))
    doctor.post(
        url + "/supplement-requests",
        version(doctor.get(url), reportVersionId=vid, reason="补充同部位"),
    )
    sid = deliver(
        nurse,
        url,
        task,
        submit(
            p,
            url,
            "右肺上叶结节与原片对照稳定。",
            vid,
            signed_at="2026-09-13T11:30:00+08:00",
        ),
    )
    current = doctor.get(url)
    doctor.post(
        url + "/supplement-requests",
        version(current, reportVersionId=vid, reason="原版已被替换"),
        status=409,
    )
    doctor.post(
        url + "/supplement-requests",
        version(current, reportVersionId=sid, reason="仍需核对最近补充"),
    )
    assert p.get(url)["task"]["needsSupplement"]


def test_changed_parent_retires_descendants_and_manual_proposal(doctor, nurse, bound):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    material = submit(p, url, "右肺上叶结节本次未评价。")
    root = parent = deliver(nurse, url, task, material)
    descendants = []
    for day in ("2026-09-13", "2026-09-14"):
        doctor.post(
            url + "/supplement-requests",
            version(doctor.get(url), reportVersionId=parent, reason="请提供原目标评价"),
        )
        suffix = submit(
            p, url, "右肺上叶结节对照稳定。", parent, signed_at=day + "T11:30:00+08:00"
        )
        parent = deliver(nurse, url, task, suffix)
        descendants.append((suffix, parent))
    doctor.post(
        url + "/next-suggestions",
        version(
            doctor.get(url),
            sourceVersionId=parent,
            period={"precision": "MONTH", "month": "2027-03"},
            comment="旧版建议",
        ),
    )
    doctor.post(
        url + "/supplement-requests",
        version(doctor.get(url), reportVersionId=parent, reason="请再次核实"),
    )
    positive = "右肺上叶结节对照后无变化。"
    correct(doctor, doctor.get(material), positive, [doctor.get(url)["targetId"]])
    r = doctor.get(url)
    assert r["requests"][0]["status"] == "SUPERSEDED"
    assert r["recommendations"][0]["status"] == "STALE"
    assert not r["task"]["needsSupplement"]
    for path, vid in descendants:
        old = doctor.get(path)
        assert old["status"] == "STALE" and old["current"]["id"] == vid
        assert old["current"]["content"] == "右肺上叶结节对照稳定。"
        doctor.post(
            url + "/supplement-requests",
            version(r, reportVersionId=vid, reason="失效版本不能续补"),
            status=409,
        )
    updated = deliver(nurse, url, task, material)
    assert updated != root
    verify(doctor, url, updated, positive)
    doctor.post(url + "/completion-reviews", completion(doctor.get(url), updated))
    assert p.get(url)["result"]


def test_changed_parent_cannot_be_reused_via_unverified_supplement(
    doctor, nurse, bound
):
    pid, p = bound
    url, task = setup(doctor, pid, nurse)
    material = submit(p, url, "右肺上叶结节本次未评价。")
    parent = submit(
        p,
        url,
        "右肺上叶结节与原片对照稳定。",
        doctor.get(material)["currentVersionId"],
        signed_at="2026-09-13T11:30:00+08:00",
    )
    original = nurse.get(parent)
    correct(doctor, doctor.get(material), "右肺上叶结节原文需重新核实。", [])
    nurse.post(
        parent + "/checks",
        version(original, matches=True, comment="旧窗口晚到核对"),
        status=409,
    )
    assert doctor.get(parent)["status"] == "STALE"
    assert nurse.get(task)["status"] == "IN_PROGRESS"
