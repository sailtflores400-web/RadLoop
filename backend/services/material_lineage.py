"""Current material membership and the history of version-bound addenda."""

from collections import defaultdict

from sqlalchemy import select

from backend.models.clinical import Report, ReportVersion
from backend.models.execution import Activity, Task

from .core import rows


def report_rounds(s, d):
    """A shared link applies only to the exact current version."""
    links = s.links.get(s.versions[d.id][0].id, ())
    return {d.round_id, *(link.round_id for link in links)}


def active_materials(s, documents):
    """Resolve replacements within one round, never across a shared examination."""
    versions = {
        s.versions[d.id][0].id: d
        for d in documents
        if d.kind in ("RECHECK", "SUPPLEMENT") and d.status != "STALE"
    }
    replaced = {
        s.versions[d.id][0].parent_id
        for d in versions.values()
        if d.kind == "SUPPLEMENT"
    }
    return {vid: d for vid, d in versions.items() if vid not in replaced}, versions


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
