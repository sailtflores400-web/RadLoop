"""Independent next-round proposal, clinical decision and subsequent registration."""

from backend.errors import current, require, valid
from backend.models.clinical import (
    Plan,
    Recommendation,
    Report,
    ReportVersion,
    Round,
    Target,
)
from backend.models.work import Finding

from .core import get, one
from .plans import (
    check_source,
    check_versions,
    decision,
    finding,
    make_plan,
    register_task,
)
from .query import bounds


def check_successor(ctx, r):
    require(
        not one(
            ctx.db,
            Round,
            Round.target_id == r.target_id,
            Round.sequence > r.sequence,
            Round.status != "CANCELLED",
        ),
        "已有后续轮次，请核对该目标的最新安排",
    )


def suggest(ctx, b, key):
    r = ctx.round(key)
    current(r, b)
    bounds(b["period"])
    check_source(ctx, r.patient_id, b["sourceVersionId"])
    v = get(ctx.db, ReportVersion, b["sourceVersionId"])
    d = get(ctx.db, Report, v.report_id)
    valid(d.round_id == r.id and r.status != "CANCELLED")
    check_successor(ctx, r)
    require(
        not one(
            ctx.db,
            Recommendation,
            Recommendation.round_id == r.id,
            Recommendation.status.in_(("PENDING_REVIEW", "CONFIRMED")),
        ),
        "本轮已有待审核或已批准的建议，请核对原建议",
    )

    rec = ctx.add(
        Recommendation,
        round_id=r.id,
        source_version_id=v.id,
        exam=one(ctx.db, Plan, Plan.round_id == r.id).exam,
        period=b["period"],
        description=b["comment"],
    )
    return rec.ref()


def next_round(ctx, b, key):
    rec = get(ctx.db, Recommendation, key)
    r = ctx.round(rec.round_id)
    current(rec, b)
    require(not r.result_under_review and r.status != "CANCELLED", "请先处理原轮次问题")
    check_source(ctx, r.patient_id, rec.source_version_id)
    approve = b["decision"] == "APPROVE_NEXT"
    registration = b.get("registration")
    if approve:
        check_successor(ctx, r)
        require(
            not one(
                ctx.db,
                Finding,
                Finding.round_id == r.id,
                Finding.status == "PENDING_REVIEW",
                Finding.basis["nextReview"].as_boolean().is_(True),
            ),
            "下一轮依据有变，请先核实撤销或冲突事项",
        )
    # An approval sent while the parent was open must never turn into a
    # registration just because a different transaction closed the round.
    if registration:
        valid(approve, "驳回建议时不能登记任务")
        require(
            r.status == "COMPLETED" and r.version == registration["roundVersion"],
            "本轮结案状态或版本已改变，请重新核实",
        )
    pending = rec.status == "PENDING_REVIEW"
    require(
        pending
        or (
            registration
            and rec.status == "CONFIRMED"
            and not rec.next_round_id
            and r.status == "COMPLETED"
        ),
        "下一轮建议已处理",
    )
    origin = one(ctx.db, Finding, Finding.recommendation_id == key)
    if origin:
        if pending:
            finding(ctx, origin.id, origin.version)
        else:
            require(origin.status == "CONFIRMED", "建议原件已失效，请重新审核")
            check_versions(ctx, r.patient_id, origin.basis["versionIds"], verified=True)
        basis = origin.basis
        quotes = basis.get("quotes", [])
    else:
        # Manual suggestions use the selected, verified text version as their source.
        source = get(ctx.db, ReportVersion, rec.source_version_id)
        quotes = [
            {
                "versionId": source.id,
                "start": 0,
                "end": len(source.content),
                "quote": source.content,
            }
        ]
        basis = {
            "versionIds": [source.id],
            "origin": "MANUAL",
            "statement": rec.description,
        }
    previous = rec.period
    if approve:
        new_id = None
        ctx.can("followup.plan", "followup.register")
        bounds(b["period"])
        if not pending:
            require(b["period"] == rec.period, "请核对已审定周期")
        if registration:
            new = make_plan(
                ctx,
                {
                    "patientId": r.patient_id,
                    "targetId": r.target_id,
                    "targetLabel": get(ctx.db, Target, r.target_id).label,
                    "caseId": None,
                    "exam": rec.exam,
                    "period": b["period"],
                    "requirements": b["comment"],
                    "sourceVersionId": rec.source_version_id,
                },
            )
            register_task(ctx, new, b["comment"])
            new_id = new.id
        ctx.change(rec, status="CONFIRMED", period=b["period"], next_round_id=new_id)
    else:
        ctx.change(rec, status="DISMISSED")
    decision(
        ctx,
        r,
        b["decision"] if pending else "START_NEXT",
        b["comment"],
        basis["versionIds"],
        candidate=basis,
        quotes=quotes,
        finding=origin.id if origin else None,
        recommendation=key,
        originalPeriod=previous,
        period=rec.period,
        nextRound=rec.next_round_id,
    )
    if origin and pending:
        ctx.change(origin, status=rec.status, note=b["comment"])
    return rec.ref()


handlers = {"next": next_round, "suggestNext": suggest}
