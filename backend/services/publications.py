"""Publish, withdraw, acknowledge and cancel an arrangement in its business transaction."""

from backend.errors import current, require
from backend.models.base import now
from backend.models.clinical import Publication, Receipt, Recommendation
from backend.models.execution import Activity, Appointment, Reschedule, Task
from backend.models.work import Finding

from .core import LIVE, coverage, get, one, rows
from .jobs import recheck
from .plans import check_source, current_plan, decision, public_version
from .query import in_period
from .responsibility import end_handover, interval

PLAN_NOTICE = "新安排待确认"


def publish(ctx, r):
    ctx.can("followup.plan")
    plan = current_plan(ctx, r)
    check_source(ctx, r.patient_id, plan.source_version_id)
    t = one(
        ctx.db,
        Task,
        Task.round_id == r.id,
        Task.plan_id == plan.id,
        Task.status.in_(LIVE),
    )
    require(t, "须先登记有效任务")
    if t.appointment_id:
        booking = get(ctx.db, Appointment, t.appointment_id)
        require(
            booking.status == "BOOKED" and in_period(booking.date, plan.period),
            "原预约不在当前计划内，请先由护士核实协调结果",
        )
    require(t.owner_id or coverage(ctx.db, t.department_id, "NURSE"), "没有有效承办人")
    require(not public_version(ctx, r), "当前安排已经发布")
    pub = ctx.add(
        Publication,
        round_id=r.id,
        patient_id=r.patient_id,
        plan_id=plan.id,
        publisher_id=ctx.actor,
    )
    ctx.change(r)
    ctx.to_patient(
        r.patient_id,
        PLAN_NOTICE,
        "/patient/followups/" + r.id,
        publication_id=pub.id,
    )
    return pub


def publication(ctx, b, key):
    r = ctx.round(key)
    current(r, b)
    if ctx.operation == "publishPlan":
        publish(ctx, r)
    else:
        pub = public_version(ctx, r)
        require(pub, "发布版本已失效")
        if ctx.operation == "acknowledgePlan":
            ctx.can("followup.read")
            require(pub.id == b["publicationId"], "请重新核对当前发布版本")
            ctx.add(
                Receipt,
                publication_id=pub.id,
                patient_id=r.patient_id,
                user_id=ctx.actor,
            )
        else:
            require(r.status == "OPEN")
            ctx.change(pub, status="WITHDRAWN", reason=b["reason"])
            ctx.to_patient(
                r.patient_id, "原安排已撤回，请联系医护", "/patient/followups"
            )
        ctx.change(r)
    return r.ref()


def close_threads(ctx, t, b):
    end_handover(ctx, t, b["handover"])
    for change in rows(
        ctx.db,
        Reschedule,
        Reschedule.task_id == t.id,
        Reschedule.status.in_(["PENDING", "PROCESSING"]),
    ):
        ctx.change(change, status="CANCELLED", response=b["booking"])
    for a in rows(
        ctx.db,
        Activity,
        Activity.task_id == t.id,
        Activity.status.in_(["OPEN", "ESCALATED", "SUBMITTED", "REPLIED"]),
    ):
        if a.kind == "FEEDBACK":
            ctx.to_patient(
                t.patient_id, "已取消安排的反馈答复", "/patient/messages", b["feedback"]
            )
            ctx.change(
                a,
                status="ESCALATED" if a.dispute else "REPLIED",
                replies=a.replies
                + [
                    {
                        "author": ctx.user.name,
                        "content": b["feedback"],
                        "at": now().isoformat(),
                    }
                ],
            )
        elif a.kind == "SUPPLEMENT":
            ctx.change(a, status="SUPERSEDED")
    interval(ctx, t.patient_id, "NURSE", None, b["reason"], t.id)
    ctx.change(t, status="CANCELLED")


def cancel(ctx, b, key):
    r = ctx.round(key)
    current(r, b)
    plan = current_plan(ctx, r)
    pub = public_version(ctx, r)
    if pub:
        ctx.change(pub, status="VOIDED", reason=b["reason"])
    if pub or one(ctx.db, Publication, Publication.round_id == key):
        ctx.to_patient(
            r.patient_id, "随访安排已取消，外部预约请另行核实", "/patient/followups"
        )
    for t in rows(ctx.db, Task, Task.round_id == key, Task.status.in_(LIVE)):
        close_threads(ctx, t, b)
    for ap in rows(
        ctx.db, Appointment, Appointment.round_id == key, Appointment.status == "BOOKED"
    ):
        ctx.change(ap, reason="外部状态待核实")
    for f in rows(
        ctx.db, Finding, Finding.round_id == key, Finding.status == "PENDING_REVIEW"
    ):
        ctx.change(f, status="RESOLVED", note="安排已取消")
    for proposal in rows(
        ctx.db,
        Recommendation,
        Recommendation.round_id == r.id,
        Recommendation.status.in_(["PENDING_REVIEW", "CONFIRMED"]),
        Recommendation.next_round_id.is_(None),
    ):
        ctx.change(proposal, status="STALE")
    ctx.change(r, status="CANCELLED")
    ctx.change(plan, status="CANCELLED")
    decision(ctx, r, "CANCEL_PLAN", b["reason"], disposition=b)
    recheck(ctx, r.patient_id)
    return r.ref()


handlers = {
    "publishPlan": publication,
    "acknowledgePlan": publication,
    "withdrawPlan": publication,
    "cancelRound": cancel,
}
