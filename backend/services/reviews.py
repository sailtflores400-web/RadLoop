"""Human medical decisions. A located quote alone never confirms a target."""

from backend.errors import current, require
from backend.models.base import now
from backend.models.clinical import (
    Decision,
    Examination,
)
from backend.models.execution import Activity, Appointment, Task
from backend.models.work import Finding

from .core import get, one, rows
from .evidence import recheck_assessments, review_facts, target_review
from .jobs import recheck
from .materials import clear_for_review, materials
from .plans import (
    check_versions,
    current_plan,
    decision,
    public_version,
)
from .responsibility import interval


def review(ctx, b, key):
    r = ctx.round(key)
    current(r, b)
    plan = current_plan(ctx, r)
    t = one(ctx.db, Task, Task.round_id == r.id, Task.status == "PENDING_REVIEW")
    require(
        t and t.plan_id == plan.id and t.owner_id and t.examination_id,
        "须先核对检查并递交医生",
    )
    clear_for_review(ctx, t)
    active, versions = materials(ctx, r, b["evidenceIds"])
    facts = review_facts(ctx, r, t)
    if ctx.operation == "confirmTarget":
        quotes = target_review(ctx, r, plan, active, b)
        ctx.change(r)
        decision(
            ctx,
            r,
            "CONFIRM_TARGET",
            b["comment"],
            list(active),
            versions=versions,
            quotes=quotes,
            taskVersion=t.version,
            facts=facts,
        )
    else:
        require(public_version(ctx, r), "请先公开当前安排")
        verified = one(
            ctx.db,
            Decision,
            Decision.round_id == r.id,
            Decision.decision == "CONFIRM_TARGET",
        )
        require(
            verified
            and verified.doctor_id == ctx.actor
            and verified.snapshot.get("facts") == facts
            and verified.snapshot["plan"] == plan.id
            and verified.snapshot["target"] == r.target_id
            and verified.snapshot["versions"] == versions
            and verified.snapshot["taskVersion"] == t.version
            and set(verified.evidence_ids) == set(active),
            "请先核实当前目标、报告及依据版本",
            "REVIEW_REQUIRED",
        )
        check_versions(
            ctx,
            r.patient_id,
            (span["versionId"] for span in verified.snapshot["quotes"]),
            verified=True,
        )
        recheck_assessments(ctx, r, plan, active, verified.snapshot["quotes"])
        require(
            not one(
                ctx.db,
                Activity,
                Activity.task_id == t.id,
                Activity.kind == "FEEDBACK",
                Activity.status.in_(["OPEN", "ESCALATED"]),
            ),
            "请先处理未结患者反馈",
        )
        for a in rows(
            ctx.db,
            Activity,
            Activity.task_id == t.id,
            Activity.kind == "SUPPLEMENT",
            Activity.status == "SUBMITTED",
        ):
            ctx.change(a, status="RESOLVED")
        if t.appointment_id:
            ap = get(ctx.db, Appointment, t.appointment_id)
            exam = get(ctx.db, Examination, t.examination_id)
            if (
                ap.status == "BOOKED"
                and ap.date == exam.exam_date
                and ap.hospital == exam.hospital
            ):
                ctx.change(ap, status="FULFILLED")
        ctx.change(t, status="COMPLETED")
        interval(ctx, r.patient_id, "NURSE", None, "本轮完成", t.id)
        ctx.change(r, status="COMPLETED", result=b["comment"], completed_at=now())
        issues = [
            f
            for f in rows(
                ctx.db,
                Finding,
                Finding.round_id == r.id,
                Finding.status == "PENDING_REVIEW",
                Finding.kind != "NEXT_ROUND",
            )
            if not f.basis.get("nextReview")
        ]
        decision(
            ctx,
            r,
            "CONFIRM_COMPLETE",
            b["comment"],
            list(active),
            quotes=verified.snapshot["quotes"],
            versions=versions,
            facts=facts,
            verification=verified.id,
            reconciliation=[f.basis for f in issues],
        )
        for f in issues:
            ctx.change(f, status="RESOLVED", note="本轮已办结")
        ctx.to_round(r, "本轮结果已发布")
        recheck(ctx, r.patient_id)
    return r.ref()


handlers = {"confirmTarget": review, "complete": review}
