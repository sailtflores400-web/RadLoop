"""Point-in-time verification of the doctor's attribution and operational evidence."""

import re

from backend.errors import require, valid
from backend.models.clinical import Examination, Report, ReportVersion, Round, Target
from backend.models.execution import Appointment, Ledger
from backend.models.work import Finding

from .comparison import selected
from .core import get, one, rows
from .plans import check_source

TERMINATORS = "。！？；\n"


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


def mentions(target, text):
    return target.label in text or target.identifier in text


def reference(ctx, r, vid, quote, *, anchor=False):
    check_source(ctx, r.patient_id, vid)
    v = get(ctx.db, ReportVersion, vid)
    d = get(ctx.db, Report, v.report_id)
    valid(unique_text(v.content, quote), "对照原句缺失或重复")
    at = v.content.index(quote)
    full_statement(v.content, at, at + len(quote))
    target = get(ctx.db, Target, r.target_id)
    if mentions(target, v.content) or len(v.target_ids) > 1:
        valid(mentions(target, quote), "请引用明确关联当前目标的原句")
    if anchor and not v.target_ids and not d.round_id:
        valid(
            mentions(target, quote),
            "请在原件上核实目标原句",
        )
    else:
        valid(
            r.target_id in v.target_ids
            or (d.round_id and get(ctx.db, Round, d.round_id).target_id == r.target_id),
            "对照原件没有明确关联该目标",
        )
    return {"versionId": vid, "quote": quote, "start": at, "end": at + len(quote)}


def target_review(ctx, r, plan, active, b):
    target = get(ctx.db, Target, r.target_id)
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
    duplicates = rows(
        ctx.db, Target, Target.patient_id == r.patient_id, Target.label == target.label
    )
    for q in spans:
        v = active[q["versionId"]]
        start, end = q["start"], q["end"]
        valid(
            0 <= start < end <= len(v.content) and v.content[start:end] == q["quote"],
            "评价引文与当前原件不一致",
        )
        full_statement(v.content, start, end)
        statement = q["quote"].strip()
        # A correction can cite an earlier negative clause. Strip the old wording
        # only after establishing its unique location and same target.
        correction = re.match(r"(?:补充)?更正(.+?)(?:一句|一处|为)[，,:：]?", statement)
        if v.parent_id and correction:
            prior = get(ctx.db, ReportVersion, v.parent_id)
            require(
                unique_text(prior.content, correction[1])
                and mentions(target, correction[1]),
                "待替换原句无法唯一定位到本轮目标",
            )
            statement = statement[correction.end() :]
        require(
            not re.search(
                r"(未|未能|未予|未作|未做|未进行|无法|不能)(评价|评估|显示|对照|比较)"
                r"|不在(?:本次)?(?:评价|评估|检查)范围|未纳入(?:评价|评估)|仅记录",
                statement,
            ),
            "明确未评价或只作记录，请先补证",
        )
        require(
            not re.search(
                r"(?:待|需)(评价|评估|核实|补证)|不确定|无法判定|尚未对照", statement
            ),
            "评价不明确，请核实或补证",
        )
        # Exclude prospective instructions. This is only a negative evidence
        # guard. A valid structural match is never an automatic clinical outcome.
        current = re.split(r"建议|拟于|拟行|计划于|下次|待复查", statement, maxsplit=1)[
            0
        ]
        assertion = current.replace(target.label, "").replace(target.identifier, "")
        require(
            mentions(target, current)
            and re.sub(r"本次|此次|[，。！？、；：,\s]", "", assertion),
            "仅有目标名称或后续建议，不能作为本轮评价",
        )
        if len(duplicates) > 1:
            require(
                target.identifier in q["quote"],
                "同部位多个目标，需补充唯一病灶标识后复核",
            )
        comparisons.update(
            (int(y) if y else None, int(m))
            for y, m in re.findall(
                r"(?:与|对照)\s*(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月", statement
            )
        )
        quotes.append(q)
    if plan.source_version_id:
        valid(
            b.get("anchorVersionId") == plan.source_version_id,
            "请引用本轮计划的依据版本",
        )
        anchor = reference(
            ctx, r, b["anchorVersionId"], b.get("anchorQuote"), anchor=True
        )
        quotes.append(anchor)
        d = get(
            ctx.db, Report, get(ctx.db, ReportVersion, plan.source_version_id).report_id
        )
        anchor_date = get(ctx.db, Examination, d.examination_id).exam_date
        comparisons -= {
            (anchor_date.year, anchor_date.month),
            (None, anchor_date.month),
        }
    if comparisons or b.get("comparisonVersionId"):
        require(b.get("comparisonVersionId"), "对照时间不同，请提供同目标对照依据")
        bridge = reference(ctx, r, b["comparisonVersionId"], b.get("comparisonQuote"))
        bv = get(ctx.db, ReportVersion, bridge["versionId"])
        bd = get(ctx.db, Report, bv.report_id)
        day = get(ctx.db, Examination, bd.examination_id).exam_date
        require(
            not (comparisons - {(day.year, day.month), (None, day.month)})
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
        "reconciliation": [dict(**f.ref(), basis=f.basis) for f in relevant],
    }
