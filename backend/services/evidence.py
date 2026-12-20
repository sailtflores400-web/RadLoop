"""Point-in-time verification of the doctor's attribution and operational evidence."""

from backend.errors import require, valid
from backend.models.clinical import Examination, Report, ReportVersion, Round, Target
from backend.models.execution import Appointment, Ledger
from backend.models.work import Finding

from .assessment_text import (
    TERMINATORS,
    OtherTargets,
    affects_parent,
    assessment_supported,
    comparison_dates,
    contains_name,
    correction,
    mentions,
    unmatched,
)
from .comparison import selected
from .core import get, one, rows
from .plans import check_source, check_versions


def full_statement(content, start, end):
    # Match the sentence options shown by TargetVerification. Both sides count
    # Unicode scalar values and keep the actual punctuation in the cited span.
    valid(
        (not start or content[start - 1] in TERMINATORS)
        and (end == len(content) or content[end - 1] in TERMINATORS)
        and not any(c in TERMINATORS for c in content[start : end - 1]),
        "请引用一条完整原句，不可跨句或截断",
    )


def unique_text(content, quote):
    return bool(
        quote and quote in content and content.find(quote) == content.rfind(quote)
    )


def checked_statement(v, q):
    start, end = q["start"], q["end"]
    valid(
        0 <= start < end <= len(v.content) and v.content[start:end] == q["quote"],
        "评价引文与当前原件不一致",
    )
    full_statement(v.content, start, end)
    return q["quote"].strip()


def preserve(s, r, target, supplement, parent):
    ctx = s.ctx
    valid(
        supplement.parent_id == parent["versionId"]
        and get(ctx.db, Report, supplement.report_id).kind == "SUPPLEMENT",
        "只能引用该补充件直接关联的父版",
    )
    check_source(ctx, r.patient_id, parent["versionId"], scope=s)
    # Never bypass a current statement about this target by selecting another
    # sentence in the supplement. A future instruction is not an assessment.
    require(
        not affects_parent(target, supplement.content),
        "补充件涉及本轮评价或有撤回，请直接核实补充原句或补证",
    )
    return get(ctx.db, ReportVersion, parent["versionId"])


def reference(s, r, vid, quote, *, anchor=False):
    ctx = s.ctx
    check_source(ctx, r.patient_id, vid, scope=s)
    v = get(ctx.db, ReportVersion, vid)
    d = get(ctx.db, Report, v.report_id)
    valid(unique_text(v.content, quote), "对照原句缺失或重复")
    at = v.content.index(quote)
    full_statement(v.content, at, at + len(quote))
    target = s.targets[r.target_id]
    peers = [t.label for t in s.targets.values()]
    # A partial code in a linked document must not activate the fallback for
    # a single linked target with *no* location text.
    if (
        target.label in v.content
        or target.identifier in v.content
        or len(v.target_ids) > 1
    ):
        valid(mentions(target, quote, peers=peers), "请引用明确关联当前目标的原句")
    if anchor and not v.target_ids and not d.round_id:
        valid(
            mentions(target, quote, peers=peers),
            "请在原件上核实目标原句",
        )
    else:
        valid(
            r.target_id in v.target_ids
            or (d.round_id and get(ctx.db, Round, d.round_id).target_id == r.target_id),
            "对照原件没有明确关联该目标",
        )
    return {"versionId": vid, "quote": quote, "start": at, "end": at + len(quote)}


def assessment_statement(ctx, target, v, q, statement, peers):
    change = correction(statement) if v.parent_id else None
    if change:
        prior = get(ctx.db, ReportVersion, v.parent_id)
        require(
            unique_text(prior.content, change[1])
            and mentions(target, change[1], peers=peers.labels),
            "待替换原句无法唯一定位到本轮目标",
        )
        statement = statement[change.end() :]
    require(
        assessment_supported(
            target, v.content, q, replaced=change[1] if change else None, peers=peers
        ),
        "原句不能支持本轮目标评价，或同版存在否定、撤回或冲突，请核实或补证",
    )
    return statement


def recheck_assessments(s, r, plan, active, quotes):
    # Re-use the same review checks on the signed snapshot. Only the current
    # target set and evidence are authoritative for an unfinished round.
    stored = {q["versionId"]: q for q in quotes}
    attribution = []
    for vid in active:
        span = stored.pop(vid, None)
        require(span, "请重新核实本轮评价原句", "REVIEW_REQUIRED")
        if parent := span.get("preservedVersionId"):
            prior = stored.pop(parent, None)
            require(prior, "请重新核实父版评价原句", "REVIEW_REQUIRED")
            span = dict(span, preserved=prior)
        attribution.append(span)
    anchor = stored.pop(plan.source_version_id, {})
    require(len(stored) <= 1, "请重新核实对照依据", "REVIEW_REQUIRED")
    bridge = next(iter(stored.values()), {})
    target_review(
        s,
        r,
        plan,
        active,
        {
            "targetId": r.target_id,
            "attribution": attribution,
            "anchorVersionId": anchor.get("versionId"),
            "anchorQuote": anchor.get("quote"),
            "comparisonVersionId": bridge.get("versionId"),
            "comparisonQuote": bridge.get("quote"),
        },
    )


def target_review(s, r, plan, active, b):
    ctx = s.ctx
    target = s.targets[r.target_id]
    valid(b.get("targetId") == target.id, "请明确核实当前目标标识")
    spans = b.get("attribution", [])
    valid(
        spans
        and len(spans) == len(active)
        and {q["versionId"] for q in spans} == set(active),
        "每份材料应指定一条评价原句",
    )
    quotes = []
    comparisons = set()
    peers = OtherTargets.in_chart(target, s.targets)
    for q in spans:
        v = active[q["versionId"]]
        statement = checked_statement(v, q)
        if "preserved" in q:
            current = dict(q)
            q = current.pop("preserved")
            v = preserve(s, r, target, v, q)
            statement = checked_statement(v, q)
            quotes.append(dict(current, preservedVersionId=v.id))
        if target.label in peers.labels:
            require(
                contains_name(q["quote"], target.identifier),
                "同部位多个目标，需补充唯一病灶标识后复核",
            )
        statement = assessment_statement(ctx, target, v, q, statement, peers)
        comparisons.update(comparison_dates(target, statement, peers))
        quotes.append(q)
    if plan.source_version_id:
        valid(
            b.get("anchorVersionId") == plan.source_version_id,
            "请引用本轮计划的依据版本",
        )
        anchor = reference(
            s, r, b["anchorVersionId"], b.get("anchorQuote"), anchor=True
        )
        quotes.append(anchor)
        d = get(
            ctx.db, Report, get(ctx.db, ReportVersion, plan.source_version_id).report_id
        )
        anchor_date = get(ctx.db, Examination, d.examination_id).exam_date
        comparisons = unmatched(comparisons, anchor_date)
    if comparisons or b.get("comparisonVersionId"):
        require(b.get("comparisonVersionId"), "对照时间不同，请提供同目标对照依据")
        bridge = reference(s, r, b["comparisonVersionId"], b.get("comparisonQuote"))
        bv = get(ctx.db, ReportVersion, bridge["versionId"])
        bd = get(ctx.db, Report, bv.report_id)
        day = get(ctx.db, Examination, bd.examination_id).exam_date
        require(
            not unmatched(comparisons, day)
            and (not plan.source_version_id or bv.parent_id == plan.source_version_id),
            "对照原件缺少到本轮原始依据的关联",
        )
        quotes.append(bridge)
    return quotes


def review_facts(ctx, r, t):
    ledger = one(ctx.db, Ledger, Ledger.target_id == r.target_id)
    target = get(ctx.db, Target, r.target_id)
    ap = get(ctx.db, Appointment, t.appointment_id) if t.appointment_id else None
    exam = get(ctx.db, Examination, t.examination_id)
    relevant = rows(
        ctx.db,
        Finding,
        Finding.round_id == r.id,
        Finding.kind != "NEXT_ROUND",
        Finding.status == "PENDING_REVIEW",
    )
    return {
        "comparison": selected(ctx.db, r.id),
        "task": t.fields("id version plan_id owner_id"),
        "target": target.fields("id version label identifier description"),
        "exam": exam.fields("id version exam exam_date hospital"),
        "booking": ap.fields("id version date status") if ap else None,
        "ledger": ledger.view("source start end status verified_by")
        if ledger
        else None,
        "reconciliation": [
            dict(**f.ref(), basis=f.basis)
            for f in relevant
            if not f.basis.get("nextReview")
        ],
    }


def require_verification(s, r, plan, t, active, versions, facts, verified):
    """Same evidence check for the doctor’s review indicator and locked command."""
    ctx = s.ctx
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
    recheck_assessments(s, r, plan, active, verified.snapshot["quotes"])
