from datetime import datetime

from sqlalchemy import ForeignKey, Index, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped
from sqlalchemy.orm import mapped_column as col

from .base import Row, now


class Job(Row):
    """One immutable model input snapshot; reconciliation has its own lease stage."""

    __tablename__ = "inference_job"
    patient_id: Mapped[str] = col(ForeignKey("patient.id"), index=True)
    doctor_id: Mapped[str | None] = col(ForeignKey("account.id"))
    target_id: Mapped[str | None] = col(ForeignKey("target.id"))
    round_id: Mapped[str | None] = col(ForeignKey("followup_round.id"))
    request_key: Mapped[str] = col(unique=True)
    config_key: Mapped[str]
    scope: Mapped[str]
    source: Mapped[str]
    mapping: Mapped[dict]
    payload: Mapped[dict]
    metadata_snapshot: Mapped[dict]
    status: Mapped[str] = col(default="QUEUED")
    stage: Mapped[str] = col(default="INFER")
    available_at: Mapped[datetime] = col(default=now)
    lease_until: Mapped[datetime | None]
    lease_token: Mapped[str | None]
    failures: Mapped[int] = col(default=0)
    last_error: Mapped[str | None]
    finished_at: Mapped[datetime | None]
    retry_of: Mapped[str | None] = col(ForeignKey("inference_job.id"))
    __table_args__ = (Index("claim_ready", "status", "available_at", "lease_until"),)

    @property
    def version_ids(self):
        """PostgreSQL JSONB objects have no input order. The document array is authoritative."""
        if self.payload:
            return [self.mapping[d["ref"]] for d in self.payload["documents"]]
        # Rejected inputs have no payload. Reconstruct the local d1, d2, ... sequence.
        return [self.mapping[f"d{i}"] for i in range(1, len(self.mapping) + 1)]


class Attempt(Row):
    __tablename__ = "job_attempt"
    job_id: Mapped[str] = col(ForeignKey("inference_job.id"), index=True)
    worker: Mapped[str]
    stage: Mapped[str]
    wait_ms: Mapped[int]
    elapsed_ms: Mapped[int | None]
    error: Mapped[str | None]
    finished_at: Mapped[datetime | None]
    transport: Mapped[dict | None] = col(JSONB(none_as_null=True))


class Result(Row):
    __tablename__ = "candidate_set"
    job_id: Mapped[str] = col(ForeignKey("inference_job.id"), unique=True)
    validated: Mapped[dict]


class Finding(Row):
    __tablename__ = "review_issue"
    patient_id: Mapped[str] = col(ForeignKey("patient.id"), index=True)
    round_id: Mapped[str | None] = col(ForeignKey("followup_round.id"), index=True)
    target_id: Mapped[str | None] = col(ForeignKey("target.id"))
    job_id: Mapped[str | None] = col(ForeignKey("inference_job.id"))
    recommendation_id: Mapped[str | None] = col(ForeignKey("recommendation.id"))
    signature: Mapped[str]
    kind: Mapped[str]
    status: Mapped[str] = col(default="PENDING_REVIEW")
    summary: Mapped[str]
    action: Mapped[str]
    note: Mapped[str] = col(default="")
    basis: Mapped[dict]
    __table_args__ = (
        Index(
            "one_pending_issue",
            "signature",
            unique=True,
            postgresql_where=text("status='PENDING_REVIEW'"),
        ),
    )


class Support(Row):
    __tablename__ = "issue_support"
    finding_id: Mapped[str] = col(ForeignKey("review_issue.id"), index=True)
    result_id: Mapped[str] = col(ForeignKey("candidate_set.id"))
    __table_args__ = (UniqueConstraint("finding_id", "result_id"),)


class Heartbeat(Row):
    __tablename__ = "worker_heartbeat"
    config_key: Mapped[str]
    provider: Mapped[str]
    model_status: Mapped[str | None]
