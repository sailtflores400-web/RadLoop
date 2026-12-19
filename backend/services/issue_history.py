"""Stop pending actions when their exact source is invalidated. Decisions stay immutable."""

from sqlalchemy import select

from backend.models.clinical import Recommendation
from backend.models.work import Finding, Job, Result, Support

from .core import modify, rows


def retire(db, issues, reason, *, change=modify):
    ids = set()
    for item in issues:
        if item.status != "PENDING_REVIEW":
            continue
        change(item, status="STALE", note=reason)
        if item.recommendation_id:
            ids.add(item.recommendation_id)
    if ids:
        for rec in rows(
            db,
            Recommendation,
            Recommendation.id.in_(ids),
            Recommendation.status == "PENDING_REVIEW",
        ):
            change(rec, status="STALE")


def supersede_candidates(db, job, validated):
    # Close the interval between saving a different extraction and its reconciliation.
    # Matching by the entire local input mapping also covers explicit configuration changes.
    stmt = (
        select(Finding)
        .join(Support, Support.finding_id == Finding.id)
        .join(Result, Result.id == Support.result_id)
        .join(Job, Job.id == Result.job_id)
        .where(
            Finding.patient_id == job.patient_id,
            Finding.status == "PENDING_REVIEW",
            Job.patient_id == job.patient_id,
            Job.target_id == job.target_id,
            Job.round_id == job.round_id,
            Job.mapping == job.mapping,
            Job.created_at < job.created_at,
            Result.validated != validated,
        )
    )
    retire(db, db.scalars(stmt).unique(), "相同原件的重新提取结果已变化")
