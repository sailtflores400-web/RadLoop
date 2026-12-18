from datetime import date

from sqlalchemy import or_, select

from backend.errors import allow, current, require, valid
from backend.models.base import now
from backend.models.clinical import Examination, Plan, Round
from backend.models.execution import Handover, Task
from backend.models.identity import Account, Department, Patient

from .core import coverage, eligible, get, rows
from .jobs import recheck
from .query import match, overdue, page
from .responsibility import interval

WAITING = ("PENDING_ASSIGNMENT", "PENDING_ACCEPTANCE")


def nurse(ctx, user_id, dept):
    person = get(ctx.db, Account, user_id)
    allow(
        eligible(ctx.db, person, "NURSE", dept), "目标护士不在授权范围内或缺少必要权限"
    )
    return person


def assignment(ctx, q, key):
    duty = ctx.operation == "duty"
    coordination = ctx.operation == "assignmentQueue"
    if coordination and not (ctx.manager and "patient.transfer" in ctx.grants):
        return []
    if duty and not ctx.duty:
        return page(q, [])
    dep = get(ctx.db, Department, ctx.dept)
    data = []
    stmt = (
        select(Task, Patient.number, Plan, Round, Account.name)
        .join(Patient, Patient.id == Task.patient_id)
        .join(Plan, Plan.id == Task.plan_id)
        .join(Round, Round.id == Task.round_id)
        .outerjoin(Account, Account.id == Task.assigned_id)
        .where(Task.department_id == ctx.dept, Task.status.in_(WAITING))
    )
    if coordination:
        stmt = stmt.where(
            or_(Task.requires_coordination, Task.assigned_id.is_not(None))
        )
    elif not duty:
        stmt = stmt.where(Task.assigned_id == ctx.actor)
    for t, number, plan, r, name in ctx.db.execute(stmt.order_by(Task.created_at)):
        if duty:
            if match(q, number[-4:], name, status=t.status):
                data.append(
                    dict(
                        **t.ref(),
                        patientNumber="…" + number[-4:],
                        department=dep.name,
                        assignedName=name,
                        period=plan.period,
                        status=t.status,
                        overdue=overdue(r, plan),
                        lastReminderAt=t.last_reminder_at.isoformat()
                        if t.last_reminder_at
                        else None,
                    )
                )
        else:
            data.append(
                dict(
                    **t.ref(),
                    department=dep.name,
                    numberSuffix=number[-4:],
                    period=plan.period,
                    assigned=bool(t.assigned_id),
                )
            )
    return page(q, data) if duty else data


def assign_to(ctx, t, nurse_id):
    ctx.can("followup.assign")
    require(t.status in WAITING and not t.owner_id and nurse_id != t.assigned_id)
    if t.assigned_id or t.requires_coordination:
        ctx.can("patient.transfer")
        allow(ctx.manager and t.department_id == ctx.dept, "仅授权协调人可重新分派")
        ctx.proof["manager"] = ctx.dept
    nurse(ctx, nurse_id, t.department_id)
    require(coverage(ctx.db, t.department_id, "NURSE"), "请先配置值守承办人")
    ctx.change(
        t, status="PENDING_ACCEPTANCE", assigned_id=nurse_id, requires_coordination=True
    )
    ctx.notify(nurse_id, "NURSE", "任务待签收", "/nurse/tasks")
    recheck(ctx, t.patient_id)


def assign(ctx, b, key):
    if ctx.operation == "reassign":
        t = get(ctx.db, Task, key)
        allow(
            ctx.manager
            and ctx.dept == t.department_id
            and "patient.transfer" in ctx.grants
        )
        require(t.requires_coordination or t.assigned_id, "首次分派由主管医生发起")
    else:
        t = ctx.task(key)
    current(t, b)
    assign_to(ctx, t, b["nurseId"])
    return t.ref()


def take(ctx, t, reason):
    nurse(ctx, ctx.actor, t.department_id)
    interval(ctx, t.patient_id, "NURSE", ctx.actor, reason, t.id)
    ctx.change(
        t,
        status="PENDING_REVIEW" if t.resume_review else "IN_PROGRESS",
        owner_id=ctx.actor,
        assigned_id=ctx.actor,
        accepted_at=now(),
        requires_coordination=False,
        resume_review=False,
    )
    ctx.change(get(ctx.db, Round, t.round_id))
    recheck(ctx, t.patient_id)


def accept(ctx, b, key):
    t = get(ctx.db, Task, key)
    allow(t.assigned_id == ctx.actor and t.department_id == ctx.dept)
    current(t, b)
    require(t.status == "PENDING_ACCEPTANCE")
    ctx.proof["assignment"] = key
    if ctx.operation == "decline":
        require(coverage(ctx.db, ctx.dept, "NURSE"))
        ctx.change(
            t, status="PENDING_ASSIGNMENT", assigned_id=None, requires_coordination=True
        )
        p = get(ctx.db, Patient, t.patient_id)
        ctx.notify(
            p.doctor_id,
            "DOCTOR",
            "拒收退回，待分派",
            "/doctor/followups/" + t.round_id,
            p.id,
        )
        recheck(ctx, t.patient_id)
    else:
        take(ctx, t, "本人签收")
    return t.ref()


def remind(ctx, b, key):
    t = get(ctx.db, Task, key)
    allow(ctx.duty and t.department_id == ctx.dept)
    current(t, b)
    require(t.status in WAITING)
    ctx.proof["duty"] = ctx.dept
    if t.assigned_id:
        ctx.notify(t.assigned_id, "NURSE", "值守提醒，请签收", "/nurse/tasks")
    else:
        p = get(ctx.db, Patient, t.patient_id)
        if t.requires_coordination or not p.doctor_id:
            for manager in coverage(ctx.db, t.department_id, "DOCTOR"):
                ctx.notify(
                    manager.id, "DOCTOR", "值守提醒，请核实协调队列", "/doctor/patients"
                )
        else:
            ctx.notify(
                p.doctor_id,
                "DOCTOR",
                "值守提醒，请分派",
                "/doctor/followups/" + t.round_id,
                p.id,
            )
    return ctx.change(t, last_reminder_at=now()).ref()


def examined(ctx, b, key):
    from .documents import check_date

    t = ctx.task(key, active=True)
    current(t, b)
    require(not t.examination_id, "检查已经登记")
    check_date(b["date"], None)
    e = ctx.add(
        Examination,
        patient_id=t.patient_id,
        recorded_by=ctx.actor,
        hospital=b["hospital"],
        exam=get(ctx.db, Plan, t.plan_id).exam,
        exam_date=date.fromisoformat(b["date"]),
    )
    ctx.change(t, examination_id=e.id)
    ctx.change(get(ctx.db, Round, t.round_id))
    return t.ref()


def handover_view(h, t, names, actor, pname):
    data = h.view(
        "task_id from_id to_id reason done remaining status response decided_at"
    )
    if t.owner_id != actor or t.status != "IN_PROGRESS":
        data.update(
            reason="详见原责任人记录",
            done="接收后核对",
            remaining="接收后核对",
            response="",
        )
        pname = "待接收任务" if h.status == "PENDING" else "历史交接"
    return dict(
        **data,
        patientName=pname,
        fromName=names.get(h.from_id, "原护士"),
        toName=names.get(h.to_id, "接收护士"),
    )


def handovers(ctx, q, key):
    items = rows(
        ctx.db,
        Handover,
        or_(Handover.from_id == ctx.actor, Handover.to_id == ctx.actor),
    )
    tasks = {
        t.id: t
        for t in rows(
            ctx.db,
            Task,
            Task.id.in_({h.task_id for h in items}),
            Task.department_id == ctx.dept,
        )
    }
    names = dict(
        ctx.db.execute(
            select(Account.id, Account.name).where(Account.department_id == ctx.dept)
        ).all()
    )
    patients = dict(
        ctx.db.execute(
            select(Patient.id, Patient.name).where(
                Patient.id.in_({t.patient_id for t in tasks.values()})
            )
        ).all()
    )
    output = []
    for h in items:
        if h.task_id not in tasks:
            continue
        t = tasks[h.task_id]
        view = handover_view(h, t, names, ctx.actor, patients[t.patient_id])
        kind = (
            "DONE" if h.status != "PENDING" else "IN" if h.to_id == ctx.actor else "OUT"
        )
        if match(
            q,
            view["patientName"],
            view["fromName"],
            view["toName"],
            kind=kind,
            status=h.status,
            when=h.created_at,
        ):
            output.append(view)
    return page(q, output)


def handover(ctx, b, key):
    if ctx.operation == "handover":
        t = ctx.task(b["taskId"], active=True)
        current(t, b)
        valid(ctx.actor != b["toId"])
        nurse(ctx, b["toId"], t.department_id)
        h = ctx.add(
            Handover,
            task_id=t.id,
            from_id=ctx.actor,
            to_id=b["toId"],
            reason=b["reason"],
            done=b["done"],
            remaining=b["remaining"],
        )
        ctx.notify(h.to_id, "NURSE", "待处理交接", "/nurse/handovers")
    else:
        h = get(ctx.db, Handover, key)
        t = get(ctx.db, Task, h.task_id)
        cancel = ctx.operation == "cancelHandover"
        allow(
            ctx.actor == (h.from_id if cancel else h.to_id)
            and t.department_id == ctx.dept
        )
        current(h, b)
        require(
            h.status == "PENDING"
            and t.status == "IN_PROGRESS"
            and t.owner_id == h.from_id,
            "交接或责任已变化",
        )
        status = {
            "acceptHandover": "ACCEPTED",
            "rejectHandover": "REJECTED",
            "cancelHandover": "CANCELLED",
        }[ctx.operation]
        ctx.change(h, status=status, response=b.get("reason", ""), decided_at=now())
        if status == "ACCEPTED":
            take(ctx, t, "交接接收 · " + h.id)
        ctx.notify(
            h.to_id if cancel else h.from_id, "NURSE", "交接已处理", "/nurse/handovers"
        )
        ctx.proof["handover"] = h.id
    ctx.change(t)
    return h.ref()


handlers = {
    "assignmentQueue": assignment,
    "reassign": assign,
    "inbox": assignment,
    "duty": assignment,
    "remindDuty": remind,
    "decline": accept,
    "accept": accept,
    "assign": assign,
    "examined": examined,
    "handovers": handovers,
    "handover": handover,
    "acceptHandover": handover,
    "rejectHandover": handover,
    "cancelHandover": handover,
}
