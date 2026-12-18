from datetime import date, datetime

from sqlalchemy import CheckConstraint, ForeignKey, Index, UniqueConstraint, text
from sqlalchemy.orm import Mapped
from sqlalchemy.orm import mapped_column as col

from .base import Row


class Target(Row):
    __tablename__ = "target"
    patient_id: Mapped[str] = col(ForeignKey("patient.id"), index=True)
    identifier: Mapped[str] = col(unique=True)
    label: Mapped[str]
    description: Mapped[str]


class Case(Row):
    __tablename__ = "case_sheet"
    patient_id: Mapped[str] = col(ForeignKey("patient.id"), index=True)
    doctor_id: Mapped[str] = col(ForeignKey("account.id"))
    number: Mapped[str] = col(unique=True)
    status: Mapped[str]


class CaseVersion(Row):
    __tablename__ = "case_version"
    case_id: Mapped[str] = col(ForeignKey("case_sheet.id"), index=True)
    author_id: Mapped[str] = col(ForeignKey("account.id"))
    data: Mapped[dict]
    reason: Mapped[str]
    __table_args__ = (UniqueConstraint("case_id", "version"),)


class Round(Row):
    __tablename__ = "followup_round"
    patient_id: Mapped[str] = col(ForeignKey("patient.id"), index=True)
    target_id: Mapped[str] = col(ForeignKey("target.id"))
    sequence: Mapped[int]
    case_id: Mapped[str | None] = col(ForeignKey("case_sheet.id"))
    status: Mapped[str] = col(default="OPEN")
    completed_at: Mapped[datetime | None]
    result: Mapped[str] = col(default="")
    result_under_review: Mapped[bool] = col(default=False)
    __table_args__ = (
        UniqueConstraint("target_id", "sequence"),
        Index(
            "one_open_round",
            "target_id",
            unique=True,
            postgresql_where=text("status='OPEN'"),
        ),
    )


class Examination(Row):
    __tablename__ = "examination"
    patient_id: Mapped[str] = col(ForeignKey("patient.id"), index=True)
    hospital: Mapped[str]
    exam: Mapped[str]
    exam_date: Mapped[date]
    recorded_by: Mapped[str] = col(ForeignKey("account.id"))


class Report(Row):
    __tablename__ = "report"
    patient_id: Mapped[str] = col(ForeignKey("patient.id"), index=True)
    round_id: Mapped[str | None] = col(ForeignKey("followup_round.id"), index=True)
    examination_id: Mapped[str] = col(ForeignKey("examination.id"))
    code: Mapped[str]
    kind: Mapped[str]
    source: Mapped[str]
    status: Mapped[str]
    check_note: Mapped[str] = col(default="")
    author_id: Mapped[str] = col(ForeignKey("account.id"))
    __table_args__ = (UniqueConstraint("patient_id", "code"),)


class ReportVersion(Row):
    __tablename__ = "report_version"
    report_id: Mapped[str] = col(ForeignKey("report.id"), index=True)
    previous_version_id: Mapped[str | None] = col(ForeignKey("report_version.id"))
    parent_id: Mapped[str | None] = col(ForeignKey("report_version.id"))
    content: Mapped[str]
    signed_at: Mapped[datetime | None]
    target_ids: Mapped[list]
    conclusion: Mapped[str]
    file_ids: Mapped[list] = col(default=list)
    author_id: Mapped[str] = col(ForeignKey("account.id"))
    reason: Mapped[str] = col(default="")
    __table_args__ = (UniqueConstraint("report_id", "version"),)


class Link(Row):
    __tablename__ = "evidence_link"
    report_version_id: Mapped[str] = col(ForeignKey("report_version.id"), index=True)
    round_id: Mapped[str] = col(ForeignKey("followup_round.id"), index=True)
    doctor_id: Mapped[str] = col(ForeignKey("account.id"))
    comment: Mapped[str]
    __table_args__ = (UniqueConstraint("round_id", "report_version_id"),)


class File(Row):
    __tablename__ = "attachment"
    name: Mapped[str]
    type: Mapped[str]
    size: Mapped[int]
    owner_id: Mapped[str] = col(ForeignKey("account.id"))
    case_id: Mapped[str | None] = col(ForeignKey("case_sheet.id"))
    report_id: Mapped[str | None] = col(ForeignKey("report.id"))
    content: Mapped[bytes] = col(deferred=True)
    __table_args__ = (
        CheckConstraint("size > 0 AND size <= 20971520"),
        CheckConstraint("num_nonnulls(case_id,report_id) <= 1"),
    )


class Plan(Row):
    __tablename__ = "plan_version"
    round_id: Mapped[str] = col(ForeignKey("followup_round.id"), index=True)
    doctor_id: Mapped[str] = col(ForeignKey("account.id"))
    previous_id: Mapped[str | None] = col(ForeignKey("plan_version.id"))
    case_version_id: Mapped[str | None] = col(ForeignKey("case_version.id"))
    source_version_id: Mapped[str | None] = col(ForeignKey("report_version.id"))
    exam: Mapped[str]
    period: Mapped[dict]
    requirements: Mapped[str]
    status: Mapped[str]
    __table_args__ = (
        Index(
            "one_active_plan",
            "round_id",
            unique=True,
            postgresql_where=text("status='ACTIVE'"),
        ),
    )


class Publication(Row):
    __tablename__ = "publication"
    patient_id: Mapped[str] = col(ForeignKey("patient.id"), index=True)
    publisher_id: Mapped[str] = col(ForeignKey("account.id"))
    case_id: Mapped[str | None] = col(ForeignKey("case_sheet.id"))
    case_version_id: Mapped[str | None] = col(ForeignKey("case_version.id"))
    round_id: Mapped[str | None] = col(ForeignKey("followup_round.id"))
    plan_id: Mapped[str | None] = col(ForeignKey("plan_version.id"))
    status: Mapped[str] = col(default="PUBLISHED")
    reason: Mapped[str] = col(default="")
    __table_args__ = (
        CheckConstraint(
            "(case_id IS NOT NULL AND case_version_id IS NOT NULL AND round_id IS NULL AND plan_id IS NULL) OR (case_id IS NULL AND case_version_id IS NULL AND round_id IS NOT NULL AND plan_id IS NOT NULL)"
        ),
        Index(
            "one_public_case",
            "case_id",
            unique=True,
            postgresql_where=text("status='PUBLISHED'"),
        ),
        Index(
            "one_public_round",
            "round_id",
            unique=True,
            postgresql_where=text("status='PUBLISHED'"),
        ),
    )


class Receipt(Row):
    __tablename__ = "receipt"
    publication_id: Mapped[str] = col(ForeignKey("publication.id"), unique=True)
    user_id: Mapped[str] = col(ForeignKey("account.id"))
    patient_id: Mapped[str] = col(ForeignKey("patient.id"))


class Decision(Row):
    __tablename__ = "clinical_decision"
    patient_id: Mapped[str] = col(ForeignKey("patient.id"), index=True)
    round_id: Mapped[str | None] = col(ForeignKey("followup_round.id"), index=True)
    doctor_id: Mapped[str] = col(ForeignKey("account.id"))
    decision: Mapped[str]
    comment: Mapped[str]
    evidence_ids: Mapped[list]
    snapshot: Mapped[dict]
    __table_args__ = (
        Index(
            "one_external_receipt",
            "round_id",
            unique=True,
            postgresql_where=text("decision='REVIEW_BOOKING'"),
        ),
        Index(
            "single_completion",
            "round_id",
            unique=True,
            postgresql_where=text("decision='CONFIRM_COMPLETE'"),
        ),
    )


class Recommendation(Row):
    __tablename__ = "recommendation"
    round_id: Mapped[str] = col(ForeignKey("followup_round.id"), index=True)
    source_version_id: Mapped[str] = col(ForeignKey("report_version.id"))
    exam: Mapped[str]
    period: Mapped[dict]
    description: Mapped[str]
    status: Mapped[str] = col(default="PENDING_REVIEW")
    next_round_id: Mapped[str | None] = col(ForeignKey("followup_round.id"))
    __table_args__ = (
        Index(
            "one_current_recommendation",
            "round_id",
            "source_version_id",
            unique=True,
            postgresql_where=text("status <> 'STALE'"),
        ),
    )
