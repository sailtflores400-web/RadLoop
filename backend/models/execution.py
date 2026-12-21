from datetime import date, datetime

from sqlalchemy import ForeignKey, Index, UniqueConstraint, text
from sqlalchemy.orm import Mapped
from sqlalchemy.orm import mapped_column as col

from .base import Row


class Appointment(Row):
    __tablename__ = "appointment"
    patient_id: Mapped[str] = col(ForeignKey("patient.id"), index=True)
    target_id: Mapped[str] = col(ForeignKey("target.id"), index=True)
    round_id: Mapped[str | None] = col(ForeignKey("followup_round.id"), index=True)
    code: Mapped[str]
    exam: Mapped[str]
    hospital: Mapped[str]
    date: Mapped[date]
    slot: Mapped[str]
    status: Mapped[str] = col(default="BOOKED")
    reason: Mapped[str] = col(default="")
    __table_args__ = (
        UniqueConstraint("patient_id", "code"),
        Index(
            "one_selected_appointment",
            "round_id",
            unique=True,
            postgresql_where=text("status='BOOKED'"),
        ),
    )


class Task(Row):
    __tablename__ = "execution_task"
    round_id: Mapped[str] = col(ForeignKey("followup_round.id"), index=True)
    patient_id: Mapped[str] = col(ForeignKey("patient.id"), index=True)
    plan_id: Mapped[str] = col(ForeignKey("plan_version.id"))
    department_id: Mapped[str] = col(ForeignKey("department.id"))
    appointment_id: Mapped[str | None] = col(ForeignKey("appointment.id"), unique=True)
    examination_id: Mapped[str | None] = col(ForeignKey("examination.id"))
    assigned_id: Mapped[str | None] = col(ForeignKey("account.id"), index=True)
    owner_id: Mapped[str | None] = col(ForeignKey("account.id"), index=True)
    accepted_at: Mapped[datetime | None]
    status: Mapped[str] = col(default="PENDING_ASSIGNMENT")
    purpose: Mapped[str] = col(default="FOLLOWUP")
    last_reminder_at: Mapped[datetime | None]
    requires_coordination: Mapped[bool] = col(default=False)
    resume_review: Mapped[bool] = col(default=False)
    __table_args__ = (
        Index(
            "one_live_task",
            "round_id",
            "purpose",
            unique=True,
            postgresql_where=text("status NOT IN ('COMPLETED','CANCELLED')"),
        ),
    )


class Responsibility(Row):
    __tablename__ = "responsibility"
    patient_id: Mapped[str] = col(ForeignKey("patient.id"), index=True)
    user_id: Mapped[str] = col(ForeignKey("account.id"))
    role: Mapped[str]
    task_id: Mapped[str | None] = col(ForeignKey("execution_task.id"))
    valid_from: Mapped[datetime]
    valid_to: Mapped[datetime | None]
    changed_by: Mapped[str] = col(ForeignKey("account.id"))
    reason: Mapped[str]
    __table_args__ = (
        Index(
            "one_doctor",
            "patient_id",
            unique=True,
            postgresql_where=text("role='DOCTOR' AND valid_to IS NULL"),
        ),
        Index(
            "one_nurse",
            "task_id",
            unique=True,
            postgresql_where=text("role='NURSE' AND valid_to IS NULL"),
        ),
    )


class Handover(Row):
    __tablename__ = "handover"
    task_id: Mapped[str] = col(ForeignKey("execution_task.id"), index=True)
    from_id: Mapped[str] = col(ForeignKey("account.id"))
    to_id: Mapped[str] = col(ForeignKey("account.id"))
    reason: Mapped[str]
    done: Mapped[str]
    remaining: Mapped[str]
    status: Mapped[str] = col(default="PENDING")
    response: Mapped[str] = col(default="")
    decided_at: Mapped[datetime | None]
    __table_args__ = (
        Index(
            "one_pending_handover",
            "task_id",
            unique=True,
            postgresql_where=text("status='PENDING'"),
        ),
    )


class Reschedule(Row):
    __tablename__ = "reschedule"
    task_id: Mapped[str] = col(ForeignKey("execution_task.id"), index=True)
    appointment_id: Mapped[str] = col(ForeignKey("appointment.id"))
    original_date: Mapped[date]
    desired_date: Mapped[date]
    reason: Mapped[str]
    notes: Mapped[str]
    status: Mapped[str] = col(default="PENDING")
    response: Mapped[str] = col(default="")
    needs_doctor: Mapped[bool]
    __table_args__ = (
        Index(
            "one_pending_change",
            "appointment_id",
            unique=True,
            postgresql_where=text("status IN ('PENDING','PROCESSING')"),
        ),
    )


class Activity(Row):
    """Thread of contact, patient feedback or a specific material request."""

    __tablename__ = "activity"
    task_id: Mapped[str] = col(ForeignKey("execution_task.id"), index=True)
    actor_id: Mapped[str] = col(ForeignKey("account.id"))
    kind: Mapped[str]
    content: Mapped[str]
    status: Mapped[str] = col(default="OPEN")
    report_version_id: Mapped[str | None] = col(ForeignKey("report_version.id"))
    dispute: Mapped[str | None]
    submission: Mapped[dict | None]
    replies: Mapped[list] = col(default=list)
    __table_args__ = (
        Index(
            "one_open_request",
            "task_id",
            unique=True,
            postgresql_where=text("kind='SUPPLEMENT' AND status='OPEN'"),
        ),
    )


class Ledger(Row):
    __tablename__ = "ledger_coverage"
    target_id: Mapped[str] = col(ForeignKey("target.id"), index=True)
    source: Mapped[str]
    start: Mapped[date]
    end: Mapped[date]
    status: Mapped[str]
    verified_by: Mapped[str] = col(ForeignKey("account.id"))


class ImportBatch(Row):
    __tablename__ = "import_batch"
    actor_id: Mapped[str] = col(ForeignKey("account.id"))
    file_name: Mapped[str]
    source: Mapped[str]
    count: Mapped[int]
    errors: Mapped[list]
    failed: Mapped[list]
    status: Mapped[str]
    retry_of: Mapped[str | None] = col(ForeignKey("import_batch.id"), unique=True)
