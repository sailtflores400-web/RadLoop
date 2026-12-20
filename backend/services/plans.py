"""Medical decisions, plan versions and execution registration."""

from sqlalchemy import func, select
from sqlalchemy.orm import aliased

from backend.errors import current, require, valid
from backend.models.clinical import (
    Decision,
    Plan,
    Publication,
    Report,
    ReportVersion,
    Round,
    Target,
)
from backend.models.execution import Appointment, Reschedule, Task
from backend.models.work import Finding

from .archive import new_target
from .assessment_text import contains_name
from .cases import check_basis
from .core import LIVE, coverage, get, one, rows
from .facts import exam_key
from .inference_input import latest
from .jobs import recheck
from .query import bounds, in_period


def decision(ctx, r, kind, comment, evidence=None, **context):
    plan = one(ctx.db, Plan, Plan.round_id == r.id)
    snapshot = {
        "target": r.target_id,
        "roundVersion": r.version,
        "plan": plan.id if plan else None,
        "caseVersion": plan.case_version_id if plan else None,
        "versions": evidence or [],
    }
    snapshot.update(context)
    return ctx.add(
        Decision,
        doctor_id=ctx.actor,
        patient_id=r.patient_id,
        round_id=r.id,
        comment=comment,
        decision=kind,
        evidence_ids=evidence or [],
        snapshot=snapshot,
    )


def current_plan(ctx, r, active=True):
    plan = one(ctx.db, Plan, Plan.round_id == r.id)
    require(
        r.status == "OPEN" and plan and (not active or plan.status == "ACTIVE"),
        "本轮没有可操作的有效计划",
    )
    return plan


def check_source(ctx, pid, source, *, scope=None):
    if source:
        ctx.can("report.read")
        v = get(ctx.db, ReportVersion, source)
        d = get(ctx.db, Report, v.report_id)
        valid(
            d.patient_id == pid and d.status == "VERIFIED", "请选择当前档案的核验版本"
        )
        # A review already loaded the authorized versions under this transaction.
        current = scope.versions[d.id][0] if scope else latest(ctx.db, d)
        require(current.id == source, "依据已更正，请刷新")
        # A consultation remains a historical document after its cited original
        # is corrected. Direct plan entry must check the parent just like a finding.
        if d.kind == "CONSULT" and v.parent_id:
            check_versions(ctx, pid, [v.parent_id], verified=True)


def check_versions(ctx, pid, ids, *, verified=False):
    """Re-read all evidence under the patient lock, including changes after the UI opened."""
    ids = set(ids)
    if not ids:
        return
    ctx.can("report.read")
    newer = aliased(ReportVersion)
    following = select(newer.id).where(
        newer.report_id == ReportVersion.report_id,
        newer.version > ReportVersion.version,
    )
    statement = (
        select(ReportVersion.id)
        .join(Report, Report.id == ReportVersion.report_id)
        .where(
            Report.patient_id == pid,
            ReportVersion.id.in_(ids),
            ~following.exists(),
        )
    )
    if verified:
        statement = statement.where(Report.status == "VERIFIED")
    require(
        set(ctx.db.scalars(statement)) == ids,
        "原件已更正或状态已变化，请刷新核实",
    )


def check_plan_source(ctx, pid, tid, vid, label):
    check_source(ctx, pid, vid)
    if not vid:
        return
    v = get(ctx.db, ReportVersion, vid)
    d = get(ctx.db, Report, v.report_id)
    if d.round_id:
        valid(get(ctx.db, Round, d.round_id).target_id == tid, "来源轮次与目标不符")
    elif v.target_ids:
        valid(tid in v.target_ids, "计划依据与目标不符")
    else:
        # Explicit human attribution is checked again against the anchor quote at review.
        peers = ctx.db.scalars(select(Target.label).where(Target.patient_id == pid))
        valid(
            contains_name(v.content, label, peers=peers)
            or (tid and contains_name(v.content, get(ctx.db, Target, tid).identifier)),
            "未关联目标的原件须明确记载该目标或标识",
        )


def check_plan(ctx, p, b):
    bounds(b["period"])
    valid(b["targetLabel"].strip() and b["exam"].strip() and b["requirements"].strip())
    tid = b["targetId"]
    if tid:
        t = get(ctx.db, Target, tid)
        valid(
            t.patient_id == p.id and t.label == b["targetLabel"], "请核对档案和随访目标"
        )
    check_plan_source(ctx, p.id, tid, b["sourceVersionId"], b["targetLabel"])
    check_basis(ctx, p.id, tid, b["caseId"], b.get("caseVersionId"))


def make_plan(ctx, b, draft=False, *, issue=None, comment=None):
    ctx.can("followup.plan")
    p = ctx.patient(b["patientId"])
    check_plan(ctx, p, b)
    t = (
        get(ctx.db, Target, b["targetId"])
        if b["targetId"]
        else new_target(ctx, p.id, b["targetLabel"])
    )
    require(
        not one(ctx.db, Round, Round.target_id == t.id, Round.status == "OPEN"),
        "该目标已有未结轮次，请在原轮次调整",
    )
    seq = (
        ctx.db.scalar(select(func.max(Round.sequence)).where(Round.target_id == t.id))
        or 0
    )
    r = ctx.add(
        Round, patient_id=p.id, target_id=t.id, sequence=seq + 1, case_id=b["caseId"]
    )
    ctx.add(
        Plan,
        round_id=r.id,
        doctor_id=ctx.actor,
        exam=b["exam"],
        period=b["period"],
        requirements=b["requirements"],
        status="PENDING_REVIEW" if draft else "ACTIVE",
        source_version_id=b["sourceVersionId"],
        case_version_id=b.get("caseVersionId"),
    )
    if not draft:
        if issue:
            decision(
                ctx,
                r,
                "CONFIRM_PLAN",
                comment or b["requirements"],
                issue.basis["versionIds"],
                finding=issue.id,
                candidate=issue.basis,
                corrected=b,
            )
        else:
            decision(
                ctx,
                r,
                "CONFIRM_PLAN",
                comment or b["requirements"],
                [b["sourceVersionId"]] if b["sourceVersionId"] else [],
            )
        recheck(ctx, p.id)
    return r


def finding(ctx, fid, version):
    ctx.can("audit.review")
    item = get(ctx.db, Finding, fid)
    ctx.patient(item.patient_id)
    require(
        item.version == version and item.status == "PENDING_REVIEW", "核查事项已变化"
    )
    if item.basis.get("business"):
        from .reconciliation import Chart

        actual = Chart(ctx.db, item.patient_id).business(item.target_id)
        require(
            actual == item.basis["business"],
            "台账、预约、责任或核查依据已变化，请刷新核实",
            "STALE_FINDING",
        )
    check_versions(ctx, item.patient_id, item.basis["versionIds"])
    return item


def create(ctx, b, key):
    f = None
    if b.get("findingId") or key:
        f = finding(ctx, key or b["findingId"], b.get("expectedVersion"))
        plan = b["plan"]
        valid(
            f.kind in ("MISSING", "DATA_GAP")
            and f.patient_id == plan["patientId"]
            and not f.round_id
            and (not f.target_id or f.target_id == plan["targetId"])
            and plan["sourceVersionId"] in f.basis["versionIds"],
            "候选与计划或依据不符",
        )
    r = make_plan(
        ctx, b["plan"], ctx.operation == "draftPlan", issue=f, comment=b.get("comment")
    )
    if f:
        ctx.change(
            f,
            round_id=r.id,
            target_id=r.target_id,
            status="CONFIRMED",
            note=b.get("comment", b["plan"]["requirements"]),
        )
    if ctx.operation == "confirmAndRegister":
        t = register_task(ctx, r, b["comment"])
        ctx.change(f, status="RESOLVED")
        if b["nurseId"]:
            from .tasks import assign_to

            assign_to(ctx, t, b["nurseId"])
        if b["publish"]:
            from .publications import publish

            publish(ctx, r)
    return r.ref()


def draft(ctx, b, key):
    r = ctx.round(key)
    current(r, b)
    plan = current_plan(ctx, r, False)
    require(plan.status == "PENDING_REVIEW")
    if ctx.operation == "discardDraft":
        ctx.change(plan, status="CANCELLED")
        ctx.change(r, status="CANCELLED")
        recheck(ctx, r.patient_id)
    elif ctx.operation == "editDraft":
        values = b["plan"]
        valid(values["patientId"] == r.patient_id and values["targetId"] == r.target_id)
        check_plan(ctx, ctx.patient(r.patient_id), values)
        ctx.change(plan, status="SUPERSEDED")
        ctx.add(
            Plan,
            round_id=r.id,
            doctor_id=ctx.actor,
            exam=values["exam"],
            period=values["period"],
            status="PENDING_REVIEW",
            previous_id=plan.id,
            requirements=values["requirements"],
            source_version_id=values["sourceVersionId"],
            case_version_id=values.get("caseVersionId"),
        )
        ctx.change(r, case_id=values["caseId"])
    else:
        check_source(ctx, r.patient_id, plan.source_version_id)
        check_basis(ctx, r.patient_id, r.target_id, r.case_id, plan.case_version_id)
        ctx.change(plan, status="ACTIVE")
        ctx.change(r)
        decision(
            ctx,
            r,
            "CONFIRM_PLAN",
            b["comment"],
            [plan.source_version_id] if plan.source_version_id else [],
        )
        recheck(ctx, r.patient_id)
    return r.ref()


def public_version(ctx, r):
    return one(
        ctx.db,
        Publication,
        Publication.round_id == r.id,
        Publication.status == "PUBLISHED",
    )


def change_plan(ctx, r, period, requirements, comment, source):
    ctx.can("followup.plan")
    plan = current_plan(ctx, r)
    bounds(period)
    source = source or plan.source_version_id
    check_plan_source(
        ctx, r.patient_id, r.target_id, source, get(ctx.db, Target, r.target_id).label
    )
    ctx.change(plan, status="SUPERSEDED")
    new = ctx.add(
        Plan,
        round_id=r.id,
        doctor_id=ctx.actor,
        exam=plan.exam,
        period=period,
        previous_id=plan.id,
        status="ACTIVE",
        requirements=requirements,
        source_version_id=source,
        case_version_id=plan.case_version_id,
    )
    pub = public_version(ctx, r)
    if pub:
        ctx.change(pub, status="SUPERSEDED", reason="医疗计划已调整")
        ctx.to_patient(
            r.patient_id, "原安排已停止公开，请等待医生重新发布", "/patient/followups"
        )
    t = one(ctx.db, Task, Task.round_id == r.id, Task.status.in_(LIVE))
    if t:
        ctx.change(t, plan_id=new.id)
        for change in rows(
            ctx.db,
            Reschedule,
            Reschedule.task_id == t.id,
            Reschedule.status.in_(["PENDING", "PROCESSING"]),
        ):
            needs = not in_period(change.desired_date, period)
            ctx.change(
                change,
                needs_doctor=needs,
                status="PROCESSING"
                if change.status == "PROCESSING" and needs
                else "PENDING",
            )
    ctx.change(r)
    decision(
        ctx, r, "CHANGE_PLAN", comment, [source] if source else [], previous=plan.id
    )
    recheck(ctx, r.patient_id)


def amend(ctx, b, key):
    r = ctx.round(key)
    current(r, b)
    change_plan(
        ctx, r, b["period"], b["requirements"], b["comment"], b["sourceVersionId"]
    )
    return r.ref()


def can_choose_booking(task: Task | None) -> bool:
    return task is None or (
        not task.appointment_id
        and not task.examination_id
        and task.status != "PENDING_REVIEW"
    )


def bookings(db, r: Round, plan: Plan) -> list[Appointment]:
    linked = one(
        db, Appointment, Appointment.round_id == r.id, Appointment.status == "BOOKED"
    )
    if linked:
        return [linked]
    start, end = bounds(plan.period)
    possible = rows(
        db,
        Appointment,
        Appointment.target_id == r.target_id,
        Appointment.patient_id == r.patient_id,
        Appointment.round_id.is_(None),
        Appointment.status == "BOOKED",
        Appointment.date.between(start, end),
    )
    # Use the same whitespace-only comparison as the evidence snapshot. Keep
    # the appointment and signed plan text intact, including any modifiers.
    exam = exam_key(plan.exam)
    return [a for a in possible if exam_key(a.exam) == exam]


def register_task(ctx, r, comment):
    ctx.can("followup.register")
    plan = current_plan(ctx, r)
    require(
        not one(ctx.db, Task, Task.round_id == r.id, Task.status.in_(LIVE)),
        "本轮已登记任务",
        "TASK_EXISTS",
    )
    require(coverage(ctx.db, ctx.dept, "DOCTOR"), "请先指定有效科室协调人")
    require(coverage(ctx.db, ctx.dept, "NURSE"), "请先指定有效科室值守护士")
    matches = bookings(ctx.db, r, plan)
    require(len(matches) <= 1, "存在多个匹配预约，请先由医生核实", "AMBIGUOUS_BOOKING")
    ap = matches[0] if matches else None
    if ap and not ap.round_id:
        ctx.change(ap, round_id=r.id)
    t = ctx.add(
        Task,
        round_id=r.id,
        patient_id=r.patient_id,
        plan_id=plan.id,
        department_id=ctx.dept,
        appointment_id=ap.id if ap else None,
    )
    ctx.change(r)
    decision(ctx, r, "REGISTER", comment, task=t.id, appointment=t.appointment_id)
    for f in rows(
        ctx.db,
        Finding,
        Finding.patient_id == r.patient_id,
        Finding.status == "PENDING_REVIEW",
        Finding.kind == "MISSING",
    ):
        if f.round_id == r.id or (not f.round_id and f.target_id == r.target_id):
            ctx.change(f, status="RESOLVED", round_id=r.id, note="任务已登记")
    recheck(ctx, r.patient_id)
    return t


def register(ctx, b, key):
    r = ctx.round(b["roundId"])
    current(r, b)
    require(current_plan(ctx, r).id == b["planId"], "当前计划已变更")
    if b.get("findingId"):
        f = finding(ctx, b["findingId"], b.get("findingVersion"))
        valid(f.round_id == r.id and f.kind == "MISSING")
    return register_task(ctx, r, b["comment"]).ref()


handlers = {
    "createPlan": create,
    "confirmAndRegister": create,
    "draftPlan": create,
    "discardDraft": draft,
    "editDraft": draft,
    "confirmDraft": draft,
    "amendPlan": amend,
    "register": register,
}
