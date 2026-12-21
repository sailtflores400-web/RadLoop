"""Current material membership and the history of version-bound addenda."""

from collections import defaultdict

from sqlalchemy import select
from sqlalchemy.orm import aliased, load_only

from backend.models.clinical import Report, ReportVersion
from backend.models.execution import Activity, Task

from .core import rows


def latest_report_version(version):
    """A missing parent satisfies this check for standalone originals."""
    newer = aliased(ReportVersion)
    return (
        ~select(newer.id)
        .where(newer.report_id == version.report_id, newer.version > version.version)
        .exists()
    )


def report_rounds(s, d, v):
    """A shared link applies only to the exact current version."""
    return {d.round_id, *(link.round_id for link in s.links.get(v.id, ()))}


def active_materials(documents):
    """Resolve replacements within one round, never across a shared examination."""
    versions = {
        v.id: (d, v)
        for d, v in documents
        if d.kind in ("RECHECK", "SUPPLEMENT") and d.status != "STALE"
    }
    replaced = {v.parent_id for d, v in versions.values() if d.kind == "SUPPLEMENT"}
    return {vid: pair for vid, pair in versions.items() if vid not in replaced}, sorted(
        versions
    )


def material_receipts(s):
    """Batch receipt data without reading internal text, file IDs or check notes."""
    if s.role != "PATIENT" or "report.read" not in s.grants or not s.rounds:
        return {}
    stmt = (
        select(Report, ReportVersion)
        .join(ReportVersion, ReportVersion.report_id == Report.id)
        .options(
            load_only(Report.patient_id, Report.round_id, Report.kind, Report.status),
            load_only(ReportVersion.parent_id),
        )
        .where(
            Report.patient_id.in_(s.ids),
            (Report.round_id.in_(s.rounds) | ReportVersion.id.in_(s.links)),
            latest_report_version(ReportVersion),
        )
    )
    grouped = defaultdict(list)
    for d, v in s.db.execute(stmt):
        for rid in report_rounds(s, d, v):
            if rid in s.rounds and s.rounds[rid].patient_id == d.patient_id:
                grouped[rid].append((d, v))
    receipts = {}
    for rid, docs in grouped.items():
        active, _ = active_materials(docs)
        if active:
            checked = all(d.status == "VERIFIED" for d, _ in active.values())
            receipts[rid] = "VERIFIED" if checked else "PENDING_CHECK"
    return receipts


def retire_addenda(ctx, patient_id, original_id):
    # Only explicit parent links are dependencies. A shared examination or target
    # label is never grounds for invalidating an independent report.
    children = defaultdict(list)
    stmt = (
        select(ReportVersion.parent_id, ReportVersion.id, Report)
        .join(Report, Report.id == ReportVersion.report_id)
        .where(
            Report.patient_id == patient_id,
            Report.kind == "SUPPLEMENT",
            Report.status != "STALE",
        )
    )
    for parent, vid, doc in ctx.db.execute(stmt):
        children[parent].append((doc, vid))
    retired = {original_id}
    rounds = set()
    pending = [original_id]
    while pending:
        for doc, vid in children[pending.pop()]:
            if vid in retired:
                continue
            retired.add(vid)
            pending.append(vid)
            if doc.status != "STALE":
                ctx.change(
                    doc, status="STALE", check_note="原件已更正，需按新版本重新核实"
                )
                rounds.add(doc.round_id)
    return retired, rounds


def expire_requests(ctx, retired):
    requests = rows(
        ctx.db,
        Activity,
        Activity.kind == "SUPPLEMENT",
        Activity.report_version_id.in_(retired),
        Activity.status.in_(["OPEN", "SUBMITTED"]),
    )
    if not requests:
        return set()
    tasks = {
        t.id: t for t in rows(ctx.db, Task, Task.id.in_({a.task_id for a in requests}))
    }
    for original in requests:
        ctx.change(original, status="SUPERSEDED")
    return {t.round_id for t in tasks.values()}
