"""Only an explicitly authorized, earlier same-target version can enter model context."""

from zoneinfo import ZoneInfo

from backend.errors import current, require, valid
from backend.models.clinical import Decision, Examination, Report, ReportVersion
from backend.models.work import Finding

from .core import get, one, rows
from .issue_history import retire
from .scope import Scope


def selected(db, rid):
    choice = one(
        db, Decision, Decision.round_id == rid, Decision.decision == "SET_COMPARISON"
    )
    return choice.snapshot.get("reference") if choice else None


def before(v, exam, day):
    return (
        v.signed_at
        and exam.exam_date < day
        and v.signed_at.astimezone(ZoneInfo("Asia/Shanghai")).date() <= day
    )


def choose(ctx, b, key):
    from .documents import in_round
    from .jobs import enqueue, recheck
    from .plans import check_source, decision

    ctx.can("audit.create")
    r = ctx.round(key)
    current(r, b)
    require(r.status == "OPEN", "本轮已关闭")
    scope = Scope(ctx, r.patient_id)
    docs = [
        d
        for d in scope.reports.values()
        if d.kind in ("RECHECK", "SUPPLEMENT")
        and d.status != "STALE"
        and in_round(scope, d, r.id)
    ]
    require(docs, "收到本轮材料后方可选择对照")
    vid = b["versionId"]
    old = selected(ctx.db, r.id)
    require(vid != old, "当前对照未变化")
    if vid:
        check_source(ctx, r.patient_id, vid)
        source = get(ctx.db, ReportVersion, vid)
        d = get(ctx.db, Report, source.report_id)
        valid(
            d.kind in ("ORIGINAL", "CONSULT") and source.target_ids == [r.target_id],
            "请选择明确关联同一目标的对照依据",
        )
        exam = get(ctx.db, Examination, d.examination_id)
        valid(
            all(
                before(source, exam, scope.exams[doc.examination_id].exam_date)
                for doc in docs
            ),
            "对照原件及签发时间须早于本轮检查",
        )
    ctx.change(r)
    decision(
        ctx,
        r,
        "SET_COMPARISON",
        b["reason"],
        [vid] if vid else [],
        reference=vid,
        previous=old,
    )
    issues = rows(
        ctx.db,
        Finding,
        Finding.round_id == r.id,
        Finding.status == "PENDING_REVIEW",
        Finding.job_id.is_not(None),
        Finding.kind.in_(["INSUFFICIENT", "DATA_GAP", "NEXT_ROUND"]),
    )
    retire(ctx.db, issues, "目标对照版本已变", change=ctx.change)
    for doc in docs:
        enqueue(ctx, doc, scope.versions[doc.id][0], round_row=r)
    recheck(ctx, r.patient_id)
    return r.ref()


handlers = {"selectComparison": choose}
