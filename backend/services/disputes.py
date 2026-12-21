"""Match unresolved feedback to the evidence actually used by a round."""

from sqlalchemy import select

from backend.errors import allow, require, valid
from backend.models.clinical import Decision, Examination, Report, ReportVersion, Round
from backend.models.execution import Activity, Task
from backend.models.work import Finding

from .core import digest, get, rows
from .documents import in_round
from .material_lineage import active_materials
from .scope import Scope


def scope_fields(ctx, task, body):
    kind = body.get("dispute")
    vid = body.get("reportVersionId")
    valid(bool(vid) == (kind == "REPORT"), "报告争议须指定本轮可见的报告版本")
    if (
        not kind
        and ctx.operation == "addFeedback"
        and task.examination_id
        and body["content"].startswith("【")
    ):
        # A still-open v4.0.0 form sends a fixed category and examination date.
        # Neither its free-text explanation nor any reply determines resolution.
        day = get(ctx.db, Examination, task.examination_id).exam_date
        for category in (
            "医院或检查日期有误",
            "报告或附件传错",
            "关联了其他任务",
            "可能重复登记",
        ):
            if body["content"].startswith(f"【{category}】登记检查日 {day}。"):
                kind = "EXAM" if category == "医院或检查日期有误" else "TASK"
                break
    if not kind:
        return {}
    if kind == "EXAM":
        require(task.examination_id, "本轮尚未登记检查")
    if vid:
        ctx.can("report.read")
        s = Scope(ctx, task.patient_id)
        allow(
            any(
                s.versions[d.id][0].id == vid
                and d.status != "STALE"
                and in_round(s, d, task.round_id)
                for d in s.reports.values()
            ),
            "请选择本轮当前可见的报告版本",
        )
    return {"dispute": kind, "report_version_id": vid}


def affected(a, origin, task, versions, exams):
    if a.dispute == "EXAM":
        return origin.examination_id in exams
    if a.dispute == "REPORT":
        return a.report_version_id in versions
    if a.dispute == "TARGET":
        # A disputed assessment is specific to this target and this round.
        return origin.round_id == task.round_id
    return a.dispute == "TASK" and origin.id == task.id


def cited(materials, quotes):
    return set(materials) | {q["versionId"] for q in quotes}


def unresolved(s):
    return [
        (a, s.tasks[tid])
        for tid, acts in s.activities.items()
        for a in acts
        if a.kind == "FEEDBACK" and a.dispute and a.status != "RESOLVED"
    ]


def current_disputes(s, r, task, active=None, quotes=()):
    """Use the same comparison in the review page and the locked command."""
    pending = unresolved(s)
    if not pending:
        return []
    if active is None:
        active, _ = active_materials(
            (d, s.versions[d.id][0]) for d in s.reports.values() if in_round(s, d, r.id)
        )
    versions = cited(active, quotes)
    versions.add(s.plans[r.id][0].source_version_id)
    exams = {task.examination_id}
    exams.update(
        s.documents[doc].examination_id
        for doc, revisions in s.versions.items()
        if any(v.id in versions for v in revisions)
    )
    return [a for a, origin in pending if affected(a, origin, task, versions, exams)]


def result_basis(db, pid, decisions, reviews=()):
    """Replay signed replacements, then project the proposed report revisions.

    A feedback review confirms a frozen basis. Its historical version list is
    never a replacement, even if that review is the last step before release.
    """
    cited_ids = {
        d.round_id: list(cited(d.evidence_ids, d.snapshot.get("quotes", [])))
        for d in decisions
        if d.decision == "CONFIRM_COMPLETE"
    }
    for d in sorted(decisions, key=lambda d: d.snapshot.get("roundVersion", 0)):
        if (
            d.decision == "REVIEW_CORRECTION"
            and d.round_id in cited_ids
            and not d.snapshot.get("feedback")
            and d.evidence_ids
        ):
            cited_ids[d.round_id].append(d.evidence_ids[-1])
    for f in reviews:
        if f.round_id in cited_ids and not f.basis.get("feedback"):
            cited_ids[f.round_id].append(f.basis["versionIds"][-1])

    # Key by report, not examination. A correction can skip a revision that
    # only concerned another target. Independent reports must remain intact.
    ids = {vid for versions in cited_ids.values() for vid in versions}
    docs = {
        vid: (doc, exam)
        for vid, doc, exam in db.execute(
            select(ReportVersion.id, Report.id, Report.examination_id)
            .join(Report, Report.id == ReportVersion.report_id)
            .where(Report.patient_id == pid, ReportVersion.id.in_(ids))
        )
    }
    result = {}
    for rid, versions in cited_ids.items():
        latest = {docs[v][0]: v for v in versions if v in docs}
        result[rid] = {v: docs[v][1] for v in latest.values()}
    return result


def pending_reviews(db, *where):
    return [
        f
        for f in rows(db, Finding, *where, Finding.status == "PENDING_REVIEW")
        if f.basis.get("decision")
    ]


def invalidate_open_reviews(ctx, task, feedback):
    """Forms opened before resolution must not sign a newly unblocked result."""
    reviews = pending_reviews(ctx.db, Finding.patient_id == task.patient_id)
    affected_rounds = {
        f.round_id
        for f in reviews
        if f.basis.get("feedback") == feedback.id
        or (
            not f.basis.get("feedback")
            and f.basis["versionIds"][-1] == feedback.report_version_id
        )
    }
    for r in rows(ctx.db, Round, Round.id.in_(affected_rounds)):
        ctx.change(r)


def result_disputes(s, r, task, decisions, reviews):
    versions = result_basis(s.db, r.patient_id, decisions, reviews).get(r.id, {})
    exams = {task.examination_id, *versions.values()}
    linked = {f.basis.get("feedback") for f in reviews}
    return [
        a
        for a, origin in unresolved(s)
        if a.id in linked or affected(a, origin, task, versions, exams)
    ]


def flag_signed_results(ctx, origin, feedback):
    """Freeze an affected public result, never edit the original decision."""
    pid = origin.patient_id
    signed = rows(
        ctx.db,
        Decision,
        Decision.patient_id == pid,
        Decision.decision.in_(["CONFIRM_COMPLETE", "REVIEW_CORRECTION"]),
    )
    if not signed:
        return
    tasks = {
        t.round_id: t
        for t in rows(ctx.db, Task, Task.patient_id == pid, Task.status == "COMPLETED")
    }
    rounds = {
        r.id: r
        for r in rows(
            ctx.db, Round, Round.patient_id == pid, Round.status == "COMPLETED"
        )
    }
    refs = result_basis(ctx.db, pid, signed)
    for d in signed:
        if d.decision != "CONFIRM_COMPLETE" or d.round_id not in tasks:
            continue
        t = tasks[d.round_id]
        r = rounds[d.round_id]
        versions = refs[r.id]
        if not affected(
            feedback,
            origin,
            t,
            versions,
            {t.examination_id, *versions.values()},
        ):
            continue
        ctx.change(r, result_under_review=True)
        ctx.add(
            Finding,
            patient_id=pid,
            round_id=r.id,
            target_id=r.target_id,
            signature=digest([pid, r.id, "FEEDBACK", feedback.id]),
            kind="DATA_GAP",
            summary="已结案依据存在未决差异",
            action="请到原轮次核实反馈，再复核依据与公开结论",
            basis={
                "versionIds": sorted(versions),
                "decision": d.id,
                "feedback": feedback.id,
                "coverage": False,
            },
        )
        ctx.to_round(r, "一项已发布结果正在复核")


def require_resolved(ctx, item):
    if fid := item.basis.get("feedback"):
        require(
            ctx.db.scalar(select(Activity.status).where(Activity.id == fid))
            == "RESOLVED",
            "请先在原轮次核实并解决相关反馈",
        )
