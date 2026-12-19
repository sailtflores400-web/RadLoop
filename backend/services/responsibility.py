"""Close and open responsibility intervals under the same authorization transaction."""

from sqlalchemy import or_, select

from backend.errors import allow, current, require
from backend.models.base import now
from backend.models.execution import Handover, Responsibility, Task
from backend.models.identity import Account, Binding, Department, Patient

from .core import ACTIVE, LIVE, authorized_coverage, coverage, eligible, get, one, rows
from .jobs import recheck


def interval(ctx, pid, role, user_id, reason, task_id=None):
    at = now()
    old = one(
        ctx.db,
        Responsibility,
        Responsibility.patient_id == pid,
        Responsibility.role == role,
        Responsibility.task_id == task_id,
        Responsibility.valid_to.is_(None),
    )
    if old:
        ctx.change(old, valid_to=at)
    if user_id:
        ctx.add(
            Responsibility,
            patient_id=pid,
            role=role,
            user_id=user_id,
            reason=reason,
            task_id=task_id,
            valid_from=at,
            changed_by=ctx.actor,
        )


def set_doctor(ctx, p, doctor_id, reason):
    require(doctor_id != p.doctor_id, "请选择新的主管医生")
    if doctor_id:
        doctor = get(ctx.db, Account, doctor_id)
        allow(
            eligible(ctx.db, doctor, "DOCTOR", p.department_id),
            "主管须是同科室有完整办理权限的在职医生",
        )
    else:
        require(coverage(ctx.db, p.department_id, "DOCTOR"), "需先指定有效科室协调人")
    for ticket in rows(
        ctx.db,
        Binding,
        Binding.patient_id == p.id,
        Binding.consumed_at.is_(None),
        Binding.revoked_at.is_(None),
    ):
        ctx.change(ticket, revoked_at=now(), digest=None)
    interval(ctx, p.id, "DOCTOR", doctor_id, reason)
    ctx.change(p, doctor_id=doctor_id)
    recheck(ctx, p.id)
    ctx.notify(doctor_id, "DOCTOR", "新增主管责任", "/doctor/patients/" + p.id, p.id)


def end_handover(ctx, t, reason):
    h = one(ctx.db, Handover, Handover.task_id == t.id, Handover.status == "PENDING")
    if h:
        ctx.change(h, status="CANCELLED", response=reason, decided_at=now())


def repair(ctx, accounts, reason):
    """Read each role's affected responsibility set once, including multi-role staff."""
    db = ctx.db
    staff = {u.id: u for u in accounts if u.department_id}
    if not staff:
        return
    for p in rows(db, Patient, Patient.doctor_id.in_(staff)):
        if not eligible(db, staff[p.doctor_id], "DOCTOR", p.department_id):
            set_doctor(ctx, p, None, reason)
    for t in rows(
        db,
        Task,
        Task.status.in_(LIVE),
        or_(Task.owner_id.in_(staff), Task.assigned_id.in_(staff)),
    ):
        responsible = t.owner_id or t.assigned_id
        if responsible not in staff or eligible(
            db, staff[responsible], "NURSE", t.department_id
        ):
            continue
        require(coverage(db, t.department_id, "NURSE"), "请先安排有效值守护士")
        end_handover(ctx, t, reason)
        interval(ctx, t.patient_id, "NURSE", None, reason, t.id)
        ctx.change(
            t,
            assigned_id=None,
            owner_id=None,
            accepted_at=None,
            requires_coordination=True,
            resume_review=t.status == "PENDING_REVIEW" or t.resume_review,
            status="PENDING_ASSIGNMENT",
        )
        recheck(ctx, t.patient_id)
    incoming = (
        select(Handover, Task.department_id)
        .join(Task, Task.id == Handover.task_id)
        .where(Handover.to_id.in_(staff), Handover.status == "PENDING")
    )
    for h, department in db.execute(incoming):
        if not eligible(db, staff[h.to_id], "NURSE", department):
            ctx.change(h, status="CANCELLED", response=reason, decided_at=now())


def check_queues(db):
    tasks = set(
        db.scalars(
            select(Task.department_id)
            .where(Task.status.in_(LIVE), Task.owner_id.is_(None))
            .distinct()
        )
    )
    missing = set(
        db.scalars(
            select(Patient.department_id).where(Patient.doctor_id.is_(None)).distinct()
        )
    )
    if not tasks and not missing:
        return
    team = rows(
        db,
        Account,
        Account.department_id.in_(tasks | missing),
        Account.enabled.is_(True),
    )
    by_dept = {}
    for person in team:
        by_dept.setdefault(person.department_id, []).append(person)
    for dep in rows(db, Department, Department.id.in_(tasks | missing)):
        members = by_dept.get(dep.id, [])
        require(
            authorized_coverage(db, dep, "DOCTOR", members),
            "存在未结事项，请保留有权承接和重派的协调人",
        )
        if dep.id in tasks:
            require(
                authorized_coverage(db, dep, "NURSE", members),
                "存在未签收任务，请先配置值守护士",
            )


def coordination(ctx, b, key):
    if not ctx.manager:
        return []
    return [
        dict(**p.ref(), numberSuffix=p.number[-4:])
        for p in rows(
            ctx.db,
            Patient,
            Patient.department_id == ctx.dept,
            Patient.doctor_id.is_(None),
        )
    ]


def transfer(ctx, b, key):
    p = get(ctx.db, Patient, key)
    allow(ctx.manager and ctx.dept == p.department_id)
    current(p, b)
    if ctx.operation == "takeCase":
        require(not p.doctor_id, "已由其他主管接手")
    else:
        require(p.doctor_id, "请从协调队列指派")
    ctx.proof["manager"] = ctx.dept
    set_doctor(ctx, p, b.get("doctorId") or b["newDoctorId"], b["reason"])
    return p.ref()


def history(ctx, b, key):
    ctx.patient(key)
    resp = rows(ctx.db, Responsibility, Responsibility.patient_id == key)
    if ctx.role == "NURSE":
        ctx.can("followup.read")
        owned = {
            t.id
            for t in rows(
                ctx.db,
                Task,
                Task.patient_id == key,
                Task.owner_id == ctx.actor,
                Task.status.in_(ACTIVE),
            )
        }
        resp = [r for r in resp if not r.task_id or r.task_id in owned]
    names = {
        a.id: a.name
        for a in rows(
            ctx.db,
            Account,
            Account.id.in_({i for r in resp for i in (r.user_id, r.changed_by)}),
        )
    }
    return [
        dict(
            **r.view(
                "patient_id user_id role task_id valid_from valid_to changed_by reason"
            ),
            name=names[r.user_id],
            actor=names[r.changed_by],
        )
        for r in resp
    ]


handlers = {
    "coordination": coordination,
    "takeCase": transfer,
    "transferDoctor": transfer,
    "responsibilities": history,
}
