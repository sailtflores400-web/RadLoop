"""Re-open review of the affected assertion only. Preserve every signed decision."""

from backend.errors import current, require, valid
from backend.models.base import now
from backend.models.clinical import (
    Decision,
    Link,
    Recommendation,
    Report,
    ReportVersion,
    Round,
    Target,
)
from backend.models.execution import Task
from backend.models.work import Finding

from .assessment_text import new_contradiction
from .core import digest, get, one, rows
from .disputes import pending_reviews, require_resolved, result_disputes
from .inference_input import latest
from .issue_history import retire
from .jobs import enqueue, recheck
from .material_lineage import expire_requests, retire_addenda
from .scope import Scope


def affects(db, decision, versions, old, corrected, targets):
    snapshot = decision.snapshot
    target = snapshot["target"]
    quotes = [q for q in snapshot.get("quotes", []) if q["versionId"] in versions]
    recorded = versions.intersection(snapshot["versions"])
    if not quotes and not recorded:
        return False
    # An appended reversal can leave the original quote byte-for-byte intact.
    # Only an explicit scope can exclude a target whose quote still matches.
    if not targets or target in targets:
        return True
    return any(
        corrected.content.count(q["quote"]) != 1 for q in quotes
    ) or new_contradiction(get(db, Target, target), old.content, corrected.content)


def correct(ctx, b, key):
    from .documents import target_ids

    d = get(ctx.db, Report, key)
    ctx.patient(d.patient_id)
    current(d, b)
    require(d.status != "STALE", "请按最新原件重新提交补充材料")
    old = latest(ctx.db, d)
    valid(old.content != b["content"], "原文没有变化")
    affected = target_ids(ctx, d.patient_id, b["targetIds"])
    versions = {
        v.id for v in rows(ctx.db, ReportVersion, ReportVersion.report_id == d.id)
    }
    v = ctx.add(
        ReportVersion,
        report_id=d.id,
        previous_version_id=old.id,
        version=old.version + 1,
        content=b["content"],
        signed_at=now(),
        author_id=ctx.actor,
        target_ids=old.target_ids,
        parent_id=old.parent_id,
        conclusion=old.conclusion,
        reason=b["reason"],
    )
    primary = get(ctx.db, Round, d.round_id) if d.round_id else None
    needs_check = (
        d.kind in ("RECHECK", "SUPPLEMENT") and primary and primary.status == "OPEN"
    )
    ctx.change(d, status="PENDING_CHECK" if needs_check else "VERIFIED", check_note="")
    retired, linked = retire_addenda(ctx, d.patient_id, old.id)
    expired = expire_requests(ctx, retired)
    linked.update(expired)
    superseded = set()
    invalidated = []
    for f in rows(
        ctx.db,
        Finding,
        Finding.patient_id == d.patient_id,
        Finding.status == "PENDING_REVIEW",
    ):
        if not f.basis.get("feedback") and retired.intersection(
            f.basis.get("versionIds", [])
        ):
            if f.basis.get("decision"):
                superseded.add(f.round_id)
            invalidated.append(f)
    retire(ctx.db, invalidated, "原文已更正", change=ctx.change)
    for rec in rows(
        ctx.db,
        Recommendation,
        Recommendation.source_version_id.in_(retired),
        Recommendation.next_round_id.is_(None),
        Recommendation.status.in_(["PENDING_REVIEW", "CONFIRMED"]),
    ):
        ctx.change(rec, status="STALE")
    linked.update(
        link.round_id
        for link in rows(ctx.db, Link, Link.report_version_id.in_(versions | retired))
    )
    if d.round_id:
        linked.add(d.round_id)
    decisions = rows(
        ctx.db,
        Decision,
        Decision.patient_id == d.patient_id,
        Decision.decision.in_(["CONFIRM_COMPLETE", "CONFIRM_TARGET"]),
    )
    completed = {
        item.round_id: item for item in decisions if item.decision == "CONFIRM_COMPLETE"
    }
    impacted = [
        item for item in decisions if affects(ctx.db, item, versions, old, v, affected)
    ]
    linked.update(item.round_id for item in impacted)
    for r in rows(ctx.db, Round, Round.id.in_(linked | superseded)):
        decision = completed.get(r.id)
        if decision:
            if r.id not in superseded and decision not in impacted:
                continue
            ctx.change(r, result_under_review=True)
            signature = digest([r.patient_id, r.id, "CORRECTION", d.id])
            ids = [
                q["versionId"]
                for q in decision.snapshot.get("quotes", [])
                if q["versionId"] in versions
            ]
            ctx.add(
                Finding,
                patient_id=r.patient_id,
                round_id=r.id,
                target_id=r.target_id,
                signature=signature,
                kind="DATA_GAP",
                summary="已结案依据发生更正",
                action="请复核更正语句与原决定，原结案记录保留",
                basis={
                    "versionIds": list(dict.fromkeys([*ids, old.id, v.id])),
                    "decision": decision.id,
                    "coverage": False,
                },
            )
            ctx.to_round(r, "一项已发布结果正在复核")
        elif r.status == "OPEN":
            ctx.change(r)
            t = one(ctx.db, Task, Task.round_id == r.id)
            if t:
                ctx.change(
                    t,
                    status="IN_PROGRESS" if t.status == "PENDING_REVIEW" else t.status,
                )
                if r.id in expired:
                    ctx.to_round(r, "原补证要求已失效，请等待重新核实")
                ctx.notify(
                    t.owner_id,
                    "NURSE",
                    "原件已更正，需重新核实",
                    "/nurse/tasks/" + r.id,
                    r.patient_id,
                    round_id=r.id,
                )
    enqueue(ctx, d, v)
    recheck(ctx, d.patient_id)
    return d.ref()


def review(ctx, b, key):
    ctx.can("audit.review")
    item = get(ctx.db, Finding, key)
    ctx.patient(item.patient_id)
    current(item, b)
    require(
        item.status == "PENDING_REVIEW" and item.basis.get("decision"),
        "更正复核已处理或失效",
    )
    r = ctx.round(item.round_id)
    require(
        r.version == b["roundVersion"]
        and r.status == "COMPLETED"
        and r.result_under_review,
        "原轮次状态已改变",
    )
    ids = item.basis["versionIds"]
    require(b["versionIds"] == ids, "请核实更正前后全部版本")
    if item.basis.get("feedback"):
        require_resolved(ctx, item)
    else:
        v = get(ctx.db, ReportVersion, ids[-1])
        require(
            latest(ctx.db, get(ctx.db, Report, v.report_id)).id == v.id,
            "原件再次更正，请重新核实",
        )
    reviews = pending_reviews(ctx.db, Finding.round_id == r.id)
    pending = any(f.id != item.id for f in reviews)
    # Independent feedback reviews can be signed in either order. Never adopt
    # a disputed replacement or release a result based on unresolved evidence.
    if not pending or not item.basis.get("feedback"):
        s = Scope(ctx, r.patient_id)
        task = s.task_for.get(r.id)
        require(task and task.status == "COMPLETED", "请核实原结案任务")
        signed = rows(
            ctx.db,
            Decision,
            Decision.round_id == r.id,
            Decision.decision.in_(["CONFIRM_COMPLETE", "REVIEW_CORRECTION"]),
        )
        require(
            any(
                d.decision == "CONFIRM_COMPLETE" and d.id == item.basis["decision"]
                for d in signed
            ),
            "请核实本轮原结案决定",
        )
        require(
            not result_disputes(s, r, task, signed, [item]),
            "本轮依据仍有争议，请先到原轮次核实并解决相关反馈，再复核公开结论",
        )
    ctx.change(item, status="CONFIRMED", note=b["comment"])
    ctx.add(
        Decision,
        doctor_id=ctx.actor,
        patient_id=r.patient_id,
        round_id=r.id,
        decision="REVIEW_CORRECTION",
        comment=b["comment"],
        evidence_ids=ids,
        snapshot={
            "finding": key,
            "original": item.basis["decision"],
            "reviewer": ctx.user.name,
            "feedback": item.basis.get("feedback"),
            "versions": ids,
            "roundVersion": r.version,
            "previous": r.result,
            "publicResult": b["result"],
            "target": r.target_id,
        },
    )
    ctx.change(r, result=b["result"], result_under_review=pending)
    if not pending:
        ctx.to_round(r, "随访结果已复核")
    return item.ref()


handlers = {"correctReport": correct, "reviewCorrection": review}
