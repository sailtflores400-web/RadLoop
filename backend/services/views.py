"""Explicit response projections. Patient and nurse objects never inherit internal audit data."""

from backend.errors import Rejected, allow
from backend.models.base import value
from backend.models.clinical import Decision, Recommendation, Round
from backend.models.execution import Activity, Task
from backend.models.work import Finding

from .cases import case_view
from .core import LIVE, get, rows
from .disputes import current_disputes
from .documents import in_round, report_view
from .evidence import require_verification, review_facts
from .external_receipt import pending as receipt_pending
from .longitudinal import (
    nurse_history,
    related_rounds,
    review_citations,
    source_versions,
)
from .materials import materials
from .plans import bookings, can_choose_booking
from .query import match, overdue, page
from .scope import Scope
from .tasks import handover_view


def appointment_view(s, a):
    data = a.view("patient_id round_id exam hospital date slot status reason")
    if s.role == "PATIENT":
        data["reason"] = ""
    elif s.role == "DOCTOR":
        data["verificationPending"] = receipt_pending(s, a)
    return data


def appointments(s, q):
    out = []
    for a in s.appointments.values():
        p = s.patients[a.patient_id]
        if match(
            q,
            p.name,
            p.number,
            a.hospital,
            a.exam,
            roundId=a.round_id,
            status=a.status,
            when=a.date,
        ):
            t = s.task_for.get(a.round_id)
            out.append(
                dict(
                    **appointment_view(s, a),
                    **({"targetId": a.target_id} if s.role == "DOCTOR" else {}),
                    patient=s.patient_ref(p.id),
                    taskId=t.id if t else None,
                    ownerId=t.owner_id if t else None,
                    linked=bool(t and t.appointment_id == a.id),
                )
            )
    return out


def change_view(s, t, c):
    data = c.view(
        "appointment_id task_id original_date desired_date reason notes status response needs_doctor"
    )
    # A plan amendment can return a coordinated request to PENDING while
    # retaining the nurse's note for staff. Only a final reply is public.
    if s.role == "PATIENT" and c.status in ("PENDING", "PROCESSING"):
        data["response"] = "已提交医生审核" if c.status == "PROCESSING" else ""
    return dict(**data, patientId=t.patient_id)


def changes(s, q):
    out = []
    for tid, items in s.changes.items():
        t = s.tasks[tid]
        p = s.patients[t.patient_id]
        for c in items:
            if match(q, p.name, p.number, c.reason, status=c.status, when=c.created_at):
                out.append(
                    dict(
                        **change_view(s, t, c),
                        patient=s.patient_ref(t.patient_id),
                        ownerId=t.owner_id,
                        appointment=appointment_view(
                            s, s.appointments[c.appointment_id]
                        ),
                    )
                )
    return out


def feedback_view(s, t, a):
    replies = [
        rep if s.role != "PATIENT" else {k: rep[k] for k in ("author", "at", "content")}
        for rep in a.replies
        if s.role != "PATIENT" or not rep.get("internal")
    ]
    info = {}
    if a.dispute:
        info["dispute"] = a.dispute
        if s.role == "DOCTOR" and t.round_id in s.rounds:
            r = s.rounds[t.round_id]
            target = s.targets[r.target_id]
            info["origin"] = (
                f"{target.label} · {target.identifier} · 第 {r.sequence} 轮"
            )
    if (
        a.report_version_id
        and "report.read" in s.grants
        and (label := s.feedback_reports.get(a.report_version_id))
    ):
        info.update(reportVersionId=a.report_version_id, reportLabel=label)
    return dict(
        **info,
        **a.view("task_id content status"),
        patientId=t.patient_id,
        patientName=s.patients[t.patient_id].name,
        replies=replies,
    )


def contact_view(s, t, a):
    return dict(
        **a.view("task_id kind content"),
        patientId=t.patient_id,
        author=s.name(a.actor_id),
    )


def activities(s, q):
    feedback = s.ctx.operation == "feedback"
    out = []
    for tid, items in s.activities.items():
        t = s.tasks[tid]
        p = s.patients[t.patient_id]
        for a in items:
            if (a.kind == "FEEDBACK") != feedback or a.kind == "SUPPLEMENT":
                continue
            if match(
                q,
                p.name,
                p.number,
                a.content,
                status=a.status,
                kind=a.kind,
                roundId=t.round_id,
                when=a.created_at,
            ):
                out.append(
                    feedback_view(s, t, a) if feedback else contact_view(s, t, a)
                )
    return out


def plan_view(s, p):
    view = p.view(
        "round_id doctor_id exam period requirements status source_version_id previous_id"
    )
    if s.role == "DOCTOR" and "caseSheet.read" in s.grants:
        view["caseVersionId"] = p.case_version_id
    if s.role != "DOCTOR" or "report.read" not in s.grants:
        view.update(sourceVersionId=None, previousId=None)
    return view


def round_data(s, r):
    data = r.view(
        "patient_id target_id sequence result_under_review status case_id result completed_at"
    )
    if r.case_id and r.case_id not in s.cases:
        data["caseId"] = None
    if r.result_under_review and s.role == "PATIENT":
        data["result"] = ""
    return data


def task_view(s, t):
    r = s.rounds[t.round_id]
    plan = s.plans[r.id][0]
    target = s.targets[r.target_id]
    appointment = s.appointments.get(t.appointment_id)
    handover = s.handovers.get(t.id) if "handover.read" in s.grants else None
    person = s.patients[r.patient_id]
    data = t.view(
        "round_id patient_id plan_id department_id status assigned_id owner_id appointment_id accepted_at"
    )
    if s.role == "DOCTOR":
        data["requiresCoordination"] = t.requires_coordination
    if not appointment:
        data["appointmentId"] = None
    if s.role == "PATIENT":
        data["assignedId"] = None
    return dict(
        **data,
        patient=s.patient_ref(person.id),
        target=s.target_view(target),
        plan=plan_view(s, plan),
        round=round_data(s, r),
        appointment=appointment_view(s, appointment) if appointment else None,
        assignedName=s.name(data["assignedId"]),
        ownerName=s.name(t.owner_id),
        overdue=overdue(r, plan),
        needsSupplement=any(
            a.kind == "SUPPLEMENT" and a.status == "OPEN" for a in s.activities[t.id]
        ),
        pendingHandover=handover_view(handover, t, s.names, s.ctx.actor, person.name)
        if handover
        else None,
        contacted=s.role != "PATIENT"
        and any(a.kind in ("PHONE", "VISIT") for a in s.activities[t.id]),
    )


def publication(s, p):
    ack = s.receipts.get(p.id)
    data = p.view("plan_id status reason")
    if s.role != "DOCTOR":
        data["reason"] = ""
    return dict(**data, receivedAt=value(ack.created_at) if ack else None)


def round_view(s, r):
    plan = s.plans[r.id][0]
    t = s.task_for.get(r.id)
    pub = next((p for p in s.round_pubs[r.id] if p.status == "PUBLISHED"), None)
    data = dict(
        **round_data(s, r),
        patient=s.patient_ref(r.patient_id),
        target=s.target_view(s.targets[r.target_id]),
        plan=plan_view(s, plan),
        task=task_view(s, t) if t else None,
        overdue=overdue(r, plan),
        appointments=[appointment_view(s, a) for a in s.bookings[r.id]],
        published=publication(s, pub) if pub else None,
        examinedAt=value(s.exams[t.examination_id].exam_date)
        if t and t.examination_id
        else None,
    )
    if s.role == "PATIENT" and "report.read" in s.grants and r.id in s.rounds:
        data["materialReceipt"] = s.material_receipts.get(r.id, "NONE")
    return data


def recommendation(s, rec):
    r = s.rounds[rec.round_id]
    return dict(
        **rec.view(
            "round_id source_version_id exam period description status next_round_id"
        ),
        patientId=r.patient_id,
        targetId=r.target_id,
    )


def verification(s, r, task, decisions):
    """A previous clinician's signature or stale version is not a current check."""
    review = next((d for d in decisions if d.decision == "CONFIRM_TARGET"), None)
    if not review:
        return None
    record = {
        "reviewId": review.id,
        "citations": review_citations(s, review),
        "current": False,
    }
    if not task or task.status != "PENDING_REVIEW" or not task.examination_id:
        return record
    try:
        active, versions = materials(s, r, review.evidence_ids)
        require_verification(
            s,
            r,
            s.plans[r.id][0],
            task,
            active,
            versions,
            review_facts(s.ctx, r, task),
            review,
        )
    except Rejected:
        return record
    record["current"] = True
    return record


def result_review(s, r):
    """Only the effective formal decision can attribute the public result."""
    choices = rows(
        s.db,
        Decision,
        Decision.patient_id == r.patient_id,
        Decision.round_id == r.id,
        Decision.decision.in_(["CONFIRM_COMPLETE", "REVIEW_CORRECTION"]),
    )
    # Use the signed round sequence even if the wall clock went backwards.
    if not choices or any(
        not isinstance(d.snapshot.get("roundVersion"), int) for d in choices
    ):
        return None
    last = max(d.snapshot["roundVersion"] for d in choices)
    latest = [d for d in choices if d.snapshot["roundVersion"] == last]
    if len(latest) != 1:
        return None
    d = latest[0]
    result = (
        d.comment
        if d.decision == "CONFIRM_COMPLETE"
        else d.snapshot.get("publicResult")
    )
    name = d.snapshot.get("reviewer") or s.names.get(d.doctor_id)
    if name and result == r.result and d.snapshot.get("target") == r.target_id:
        return {"name": name, "at": value(d.created_at)}
    return None


def review_context(s, r, t, data):
    if t.status == "PENDING_REVIEW":
        submissions = rows(
            s.db,
            Activity,
            Activity.task_id == t.id,
            Activity.kind == "REVIEW_SUBMISSION",
        )
        if submissions:
            a = max(submissions, key=lambda a: a.submission["taskVersion"])
            data["submission"] = {
                "author": a.submission["author"],
                "at": value(a.created_at),
                "versionIds": a.submission["versionIds"],
                "comment": a.content,
            }
    if "feedback.manage" not in s.grants:
        return
    if r.status == "COMPLETED":
        pending = {
            f.basis["feedback"]
            for f in rows(
                s.db,
                Finding,
                Finding.round_id == r.id,
                Finding.status == "PENDING_REVIEW",
            )
            if f.basis.get("feedback")
        }
        items = [
            a
            for acts in s.activities.values()
            for a in acts
            if a.id in pending and a.status != "RESOLVED"
        ]
    else:
        check = data.get("verification")
        quotes = check["citations"] if check and check["current"] else []
        items = current_disputes(s, r, t, quotes=quotes)
    data["disputes"] = [feedback_view(s, s.tasks[a.task_id], a) for a in items]


def round_detail(s, r, *, include_booking_choices=False):
    if include_booking_choices:
        allow(s.role == "DOCTOR")
        s.ctx.can("followup.plan", "appointment.read")
    data = round_view(s, r)
    if (
        s.role == "PATIENT"
        and r.status == "COMPLETED"
        and data["result"]
        and (review := result_review(s, r))
    ):
        data["resultReview"] = review
    t = s.task_for.get(r.id)
    if include_booking_choices:
        # Reuse the registration match, independent of the appointments list page.
        plan = s.plans[r.id][0]
        data["bookingChoices"] = []
        if r.status == "OPEN" and plan.status == "ACTIVE" and can_choose_booking(t):
            data["bookingChoices"] = [
                a.fields("id date hospital slot")
                for a in bookings(s.db, r, plan)
                if a.round_id is None
            ]
    # Only the signed-in owner may see a uniquely compatible late arrival.
    # Multiple matches require a doctor's choice and expose no unrelated IDs.
    if (
        s.role == "NURSE"
        and {"appointment.read", "appointment.manage"} <= s.grants
        and t
        and t.owner_id == s.ctx.actor
        and t.status == "IN_PROGRESS"
        and not (t.appointment_id or t.examination_id)
    ):
        available = bookings(s.db, r, s.plans[r.id][0])
        if available:
            data["matchedBooking"] = (
                appointment_view(s, available[0]) if len(available) == 1 else None
            )
    acts = s.activities[t.id] if t else []
    contacts = (
        []
        if s.role == "PATIENT"
        else [
            contact_view(s, t, a)
            for a in acts
            if a.kind not in ("FEEDBACK", "SUPPLEMENT")
        ]
    )
    requests = [
        dict(
            **a.view("report_version_id status"),
            roundId=r.id,
            author=s.name(a.actor_id) or "医护",
            reason=a.content,
        )
        for a in acts
        if a.kind == "SUPPLEMENT"
    ]
    changes = (
        [change_view(s, t, c) for c in s.changes[t.id]]
        if t and "appointment.read" in s.grants
        else []
    )
    staff = s.role == "DOCTOR" and "report.medicalReview" in s.grants
    recs = (
        [
            recommendation(s, rec)
            for rec in rows(s.db, Recommendation, Recommendation.round_id == r.id)
        ]
        if staff
        else []
    )
    reviews = []
    timeline = []
    decisions = rows(s.db, Decision, Decision.round_id == r.id) if staff else []
    comparison = next(
        (
            d.snapshot.get("reference")
            for d in decisions
            if d.decision == "SET_COMPARISON"
        ),
        None,
    )
    if s.role == "DOCTOR":
        data["targetRounds"] = related_rounds(s, r)
        if "report.read" in s.grants:
            sources = {p.source_version_id for p in s.plans[r.id]} | {comparison}
            sources.discard(None)
            data["sources"] = source_versions(s, sources) if sources else []
            if staff:
                data["verification"] = verification(s, r, t, decisions)
                if t:
                    review_context(s, r, t, data)
    if staff:
        for d in decisions:
            if d.decision in (
                "CONFIRM_COMPLETE",
                "REQUEST_SUPPLEMENT",
                "CONFIRM_PLAN",
                "CHANGE_PLAN",
                "APPROVE_NEXT",
                "DISMISS_NEXT",
                "CONFIRM_TARGET",
                "LINK_EVIDENCE",
                "REGISTER",
                "CANCEL_PLAN",
                "REVIEW_CORRECTION",
                "REVIEW_BOOKING",
                "START_NEXT",
                "SET_COMPARISON",
            ):
                reviews.append(
                    d.view("round_id doctor_id decision evidence_ids comment")
                )
            timeline.append(
                {
                    "at": value(d.created_at),
                    "title": d.decision,
                    "description": d.comment,
                    "actor": s.name(d.doctor_id),
                }
            )
    for p in s.round_pubs[r.id]:
        timeline.append(
            {
                "at": value(p.created_at),
                "title": "发布随访安排",
                "description": "按发布版本确认",
                "actor": s.name(p.publisher_id),
            }
        )
    if t:
        if s.role != "PATIENT":
            timeline.append(
                {
                    "at": value(t.created_at),
                    "title": "登记任务",
                    "description": "签收前由科室值守队列负责",
                    "actor": "科室",
                }
            )
        shifts = nurse_history(s, t)
        if shifts:
            timeline.extend(shifts)
        elif t.accepted_at:
            timeline.append(
                {
                    "at": value(t.accepted_at),
                    "title": "护士已签收",
                    "description": "责任已生效",
                    "actor": s.name(t.owner_id),
                }
            )
    reports = [
        report_view(s, d, r.id) for d in s.reports.values() if in_round(s, d, r.id)
    ]
    return dict(
        **data,
        comparisonVersionId=comparison,
        plans=[
            plan_view(s, p)
            for p in s.plans[r.id]
            if s.role == "DOCTOR" or p.status == "ACTIVE"
        ],
        requests=requests,
        reports=reports,
        contacts=contacts,
        changes=changes,
        timeline=sorted(timeline, key=lambda x: x["at"], reverse=True),
        recommendations=recs,
        reviews=reviews,
        receipt=case_view(s, s.cases[r.case_id])["receipt"]
        if r.case_id in s.cases
        else None,
        publications=[publication(s, p) for p in s.round_pubs[r.id]]
        if s.role == "DOCTOR"
        else [],
    )


def rounds(s, q):
    result = []
    for r in s.rounds.values():
        t = s.task_for.get(r.id)
        p = s.patients[r.patient_id]
        plan = s.plans[r.id][0]
        kinds = [t.status if t else "UNREGISTERED"]
        if t and t.status in LIVE:
            kinds.append("LIVE")
        if overdue(r, plan):
            kinds.append("OVERDUE")
        if match(
            q,
            p.name,
            p.number,
            s.targets[r.target_id].label,
            plan.exam,
            kind=kinds,
            status=r.status,
            when=r.created_at,
            roundId=r.id,
        ):
            result.append(round_view(s, r))
    return result


def tasks(s, q):
    out = []
    for t in s.tasks.values():
        v = task_view(s, t)
        kinds = []
        if v["overdue"]:
            kinds.append("OVERDUE")
        if v["needsSupplement"]:
            kinds.append("SUPPLEMENT")
        if t.status == "IN_PROGRESS":
            if not v["contacted"]:
                kinds.append("UNCONTACTED")
            if not t.examination_id:
                kinds.append("AWAITING_EXAM")
        if match(
            q,
            v["patient"]["name"],
            v["patient"]["number"],
            v["target"]["label"],
            v["plan"]["exam"],
            kind=kinds,
            status=t.status,
            when=t.created_at,
            roundId=t.round_id,
        ):
            out.append(v)
    return out


def recommendations(s, q):
    return [
        recommendation(s, rec)
        for rec in rows(s.db, Recommendation, Recommendation.round_id.in_(s.rounds))
        if match(q, status=rec.status, roundId=rec.round_id, when=rec.created_at)
    ]


def read(ctx, q, key):
    if key:
        model = Round if ctx.operation == "round" else Task
        item = get(ctx.db, model, key)
        s = Scope(ctx, item.patient_id)
        if model == Round:
            allow(key in s.rounds)
            return round_detail(
                s, item, include_booking_choices=q.get("includeBookingChoices") == "1"
            )
        allow(key in s.tasks and ctx.role != "PATIENT")
        return task_view(s, item)
    s = Scope(ctx, q.get("patientId"))
    projections = {
        "rounds": rounds,
        "tasks": tasks,
        "appointments": appointments,
        "changes": changes,
        "feedback": activities,
        "contacts": activities,
        "recommendations": recommendations,
    }
    if ctx.role == "PATIENT":
        allow(ctx.operation not in ("tasks", "contacts"))
    return page(q, projections[ctx.operation](s, q))


handlers = dict.fromkeys(
    (
        "rounds",
        "round",
        "tasks",
        "task",
        "appointments",
        "changes",
        "feedback",
        "contacts",
        "recommendations",
    ),
    read,
)
