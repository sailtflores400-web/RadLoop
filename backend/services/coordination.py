from datetime import date

from backend.errors import allow, current, require, valid
from backend.models.base import now, uid
from backend.models.clinical import Round, Target
from backend.models.execution import Activity, Appointment, Reschedule, Task
from backend.models.identity import Patient

from .core import ACTIVE, LIVE, get, one
from .disputes import flag_signed_results, invalidate_open_reviews, scope_fields
from .jobs import recheck
from .plans import bookings, can_choose_booking, change_plan, current_plan
from .query import in_period


def external(ctx, b, key):
    p = ctx.patient(b["patientId"])
    target = get(ctx.db, Target, b["targetId"])
    valid(target.patient_id == p.id)
    ap = ctx.add(
        Appointment,
        patient_id=p.id,
        target_id=target.id,
        code=b["code"],
        exam=b["exam"],
        hospital=b["hospital"],
        date=date.fromisoformat(b["date"]),
        slot=b["slot"],
    )
    recheck(ctx, p.id)
    return ap.ref()


def choose(ctx, b, key):
    r = ctx.round(key)
    current(r, b)
    plan = current_plan(ctx, r)
    t = one(ctx.db, Task, Task.round_id == r.id, Task.status.in_(LIVE))
    require(
        can_choose_booking(t),
        "本轮已有预约或检查，请先核对当前进度",
    )
    choices = bookings(ctx.db, r, plan)
    a = get(ctx.db, Appointment, b["appointmentId"])
    valid(a in choices and a.round_id is None)
    ctx.change(a, round_id=r.id)
    if t:
        ctx.change(t, appointment_id=a.id)
        ctx.notify(
            t.owner_id,
            "NURSE",
            "已有预约关联本轮",
            "/nurse/tasks/" + r.id,
            r.patient_id,
            work=True,
            round_id=r.id,
        )
        ctx.to_round(r, "本轮已核实预约")
    ctx.change(r)
    recheck(ctx, r.patient_id)
    return r.ref()


def pending(db, t):
    return one(
        db,
        Reschedule,
        Reschedule.task_id == t.id,
        Reschedule.status.in_(["PENDING", "PROCESSING"]),
    )


def appointment(ctx, b, key):
    ap = get(ctx.db, Appointment, key) if key else None
    if ap and ctx.operation == "cancelBooking":
        allow(ap.round_id)
        t = one(ctx.db, Task, Task.round_id == ap.round_id)
        allow(t and t.owner_id == ctx.actor and t.appointment_id == ap.id)
        t = ctx.task(t.id, active=True)
    else:
        t = ctx.task(b["taskId"], active=True)
    current(ap or t, b)
    r = get(ctx.db, Round, t.round_id)
    plan = current_plan(ctx, r)
    if ctx.operation == "cancelBooking":
        require(ap.status == "BOOKED" and not pending(ctx.db, t), "请先处理改期申请")
        ctx.change(ap, status="CANCELLED", reason=b["reason"])
        ctx.change(t, appointment_id=None)
        title = "预约已由护士确认取消"
    else:
        require(not t.examination_id, "检查已经登记，请先核实执行进度")
        require(not t.appointment_id, "已有有效预约")
        choices = bookings(ctx.db, r, plan)
        if ap:
            valid(ap in choices and len(choices) == 1, "请核实匹配关系")
            ctx.change(ap, round_id=r.id)
        else:
            require(not choices, "已有可用预约，请先核实")
            valid(
                in_period(date.fromisoformat(b["date"]), plan.period),
                "预约日期须在有效计划内",
            )
            ap = ctx.add(
                Appointment,
                patient_id=t.patient_id,
                target_id=r.target_id,
                round_id=r.id,
                code="A-" + uid()[:12],
                exam=plan.exam,
                hospital=b["hospital"],
                slot=b["slot"],
                date=date.fromisoformat(b["date"]),
            )
        ctx.change(t, appointment_id=ap.id)
        title = "预约信息已更新"
    ctx.change(r)
    ctx.to_round(r, title)
    recheck(ctx, r.patient_id)
    return ap.ref()


def apply(ctx, b, key):
    ap = get(ctx.db, Appointment, b["appointmentId"])
    allow(ap.patient_id == ctx.bound and ap.round_id)
    r = ctx.round(ap.round_id)
    current(ap, b)
    t = one(ctx.db, Task, Task.appointment_id == ap.id)
    require(
        t
        and t.status == "IN_PROGRESS"
        and not t.examination_id
        and ap.status == "BOOKED"
        and not pending(ctx.db, t)
    )
    day = date.fromisoformat(b["desiredDate"])
    valid(day != ap.date)
    needs = not in_period(day, current_plan(ctx, r).period)
    change = ctx.add(
        Reschedule,
        task_id=t.id,
        appointment_id=ap.id,
        original_date=ap.date,
        desired_date=day,
        needs_doctor=needs,
        reason=b["reason"],
        notes=b["notes"],
    )
    ctx.change(t)
    ctx.notify(
        t.owner_id,
        "NURSE",
        "患者申请改期",
        "/nurse/appointments",
        r.patient_id,
        work=True,
        round_id=r.id,
    )
    return change.ref()


def resolve(ctx, b, key):
    c = get(ctx.db, Reschedule, key)
    t = ctx.task(c.task_id, active=True)
    current(c, b)
    ap = get(ctx.db, Appointment, c.appointment_id)
    require(
        c.status in ("PENDING", "PROCESSING")
        and ap.status == "BOOKED"
        and t.appointment_id == ap.id
    )
    r = get(ctx.db, Round, t.round_id)
    plan = current_plan(ctx, r)
    outside = not in_period(c.desired_date, plan.period)
    if ctx.role == "PATIENT":
        ctx.can("appointment.read", "followup.read")
        status = "CANCELLED"
    elif ctx.operation == "coordinate":
        require(c.status == "PENDING" and outside, "仅需协调计划外改期")
        status = "PROCESSING"
        ctx.notify(
            get(ctx.db, Patient, r.patient_id).doctor_id,
            "DOCTOR",
            "计划外改期待审批",
            "/doctor/followups/" + r.id,
            r.patient_id,
        )
    else:
        if ctx.role == "NURSE":
            allow(c.status == "PENDING" and (not outside or ctx.operation == "reject"))
        else:
            allow(c.status == "PROCESSING" and outside)
        status = "APPROVED" if ctx.operation == "approve" else "REJECTED"
    ctx.change(c, status=status, response=b.get("comment", "患者撤销"))
    if status == "APPROVED":
        if outside:
            change_plan(
                ctx,
                r,
                {"precision": "DAY", "date": c.desired_date.isoformat()},
                plan.requirements,
                b["comment"],
                None,
            )
        ctx.change(ap, date=c.desired_date)
    ctx.change(t)
    ctx.change(r)
    ctx.to_round(r, "改期办理进度已更新")
    recheck(ctx, r.patient_id)
    return c.ref()


def nurse_handles_feedback(task):
    # A historical owner ID never restores an ended nurse assignment.
    return task.owner_id and task.status in ACTIVE


def notify_supervisor(ctx, task, *, answered=False):
    ctx.notify(
        get(ctx.db, Patient, task.patient_id).doctor_id,
        "DOCTOR",
        "反馈待核实" if answered else "反馈待回复",
        "/doctor/patients/" + task.patient_id + "?tab=feedback",
        task.patient_id,
        work=True,
        round_id=task.round_id,
    )


def activity(ctx, b, key):
    op = ctx.operation
    if op in ("contact", "addFeedback"):
        t = ctx.task(b["taskId"], active=op == "contact")
        if op == "contact":
            current(t, b)
            if b["kind"] == "EXCEPTION":
                doctor = get(ctx.db, Patient, t.patient_id).doctor_id
                ctx.notify(
                    doctor,
                    "DOCTOR",
                    "护士上报异常",
                    "/doctor/followups/" + t.round_id,
                    t.patient_id,
                )
            if b["kind"] == "REMINDER":
                ctx.to_round(
                    get(ctx.db, Round, t.round_id),
                    "护士提醒",
                    b["content"],
                    mandatory=True,
                )
        else:
            ctx.can("followup.read")
            require(t.status in (*LIVE, "COMPLETED"), "该安排已取消")
            if nurse_handles_feedback(t):
                ctx.notify(
                    t.owner_id,
                    "NURSE",
                    "患者反馈待办理",
                    "/nurse/feedback",
                    t.patient_id,
                    work=True,
                    round_id=t.round_id,
                )
            else:
                notify_supervisor(ctx, t)
        scope = scope_fields(ctx, t, b) if op == "addFeedback" else {}
        a = ctx.add(
            Activity,
            **scope,
            task_id=t.id,
            actor_id=ctx.actor,
            kind=b.get("kind", "FEEDBACK"),
            content=b["content"],
            status="OPEN" if op == "addFeedback" else "RECORDED",
        )
    else:
        ctx.can("followup.read")
        a = get(ctx.db, Activity, key)
        t = ctx.task(a.task_id)
        require(a.kind == "FEEDBACK" and a.status in ("OPEN", "ESCALATED", "REPLIED"))
        current(a, b)
        allow(ctx.role == "DOCTOR" or a.status != "ESCALATED")
        escalate = op == "escalate"
        resolve = b.get("resolve", False)
        scope = scope_fields(ctx, t, b)
        require(
            not scope or not (a.dispute or resolve), "不能替换争议范围或同时标记解决"
        )
        if resolve and a.dispute:
            allow(ctx.role == "DOCTOR")
            ctx.can("report.medicalReview")
            invalidate_open_reviews(ctx, t, a)
        # Escalated threads stay with the supervisor even after a public answer.
        supervisor = escalate or a.status == "ESCALATED" or bool(a.dispute or scope)
        reply = {
            "at": now().isoformat(),
            "author": ctx.user.name,
            "content": b.get("comment") or b.get("content"),
            "internal": escalate,
        }
        ctx.change(
            a,
            **scope,
            status="RESOLVED" if resolve else "ESCALATED" if supervisor else "REPLIED",
            replies=a.replies + [reply],
        )
        if supervisor and not resolve and ctx.role == "NURSE":
            notify_supervisor(
                ctx, t, answered=any(not rep.get("internal") for rep in a.replies)
            )
        if not escalate:
            ctx.to_round(get(ctx.db, Round, t.round_id), "医护已回复")
    if scope:
        flag_signed_results(ctx, t, a)
    if t.status in ACTIVE and (
        op == "contact"
        or (a.dispute in {"EXAM", "TASK", "TARGET"} and (scope or op == "escalate"))
    ):
        ctx.change(t)
    return a.ref()


handlers = {
    "externalBooking": external,
    "chooseBooking": choose,
    "book": appointment,
    "link": appointment,
    "cancelBooking": appointment,
    "reschedule": apply,
    "approve": resolve,
    "reject": resolve,
    "coordinate": resolve,
    "cancelChange": resolve,
    "contact": activity,
    "addFeedback": activity,
    "reply": activity,
    "escalate": activity,
}
