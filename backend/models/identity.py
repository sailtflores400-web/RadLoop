from datetime import datetime

from sqlalchemy import ForeignKey, Index, text
from sqlalchemy.orm import Mapped
from sqlalchemy.orm import mapped_column as col

from .base import Row


class Department(Row):
    __tablename__ = "department"
    code: Mapped[str] = col(unique=True)
    name: Mapped[str]
    parent_id: Mapped[str | None] = col(ForeignKey("department.id"))
    manager_ids: Mapped[list] = col(default=list)
    duty_ids: Mapped[list] = col(default=list)


class Account(Row):
    __tablename__ = "account"
    account: Mapped[str] = col(unique=True)
    name: Mapped[str]
    phone: Mapped[str | None] = col(unique=True)
    password_hash: Mapped[str | None]
    department_id: Mapped[str | None] = col(ForeignKey("department.id"), index=True)
    roles: Mapped[list]
    grants: Mapped[list] = col(default=list)
    denials: Mapped[list] = col(default=list)
    managed_departments: Mapped[list] = col(default=list)
    enabled: Mapped[bool] = col(default=True)
    force_change: Mapped[bool] = col(default=False)


class Policy(Row):
    __tablename__ = "policy"
    role: Mapped[str] = col(unique=True)
    permissions: Mapped[list]
    scope: Mapped[str]


class LoginSession(Row):
    __tablename__ = "login_session"
    user_id: Mapped[str] = col(ForeignKey("account.id"), index=True)
    role: Mapped[str]
    expires_at: Mapped[datetime]
    revoked_at: Mapped[datetime | None]


class Challenge(Row):
    __tablename__ = "challenge"
    # Keyed by purpose and hashed login identifier. Persist failed attempts independently.
    digest: Mapped[str | None]
    expires_at: Mapped[datetime]
    attempts: Mapped[int] = col(default=0)


class Patient(Row):
    __tablename__ = "patient"
    number: Mapped[str] = col(unique=True)
    department_id: Mapped[str] = col(ForeignKey("department.id"), index=True)
    doctor_id: Mapped[str | None] = col(ForeignKey("account.id"), index=True)
    name: Mapped[str]
    phone: Mapped[str]
    sex: Mapped[str]
    age: Mapped[int]
    allergies: Mapped[str] = col(default="")
    notes: Mapped[str] = col(default="")


class Binding(Row):
    __tablename__ = "binding"
    patient_id: Mapped[str] = col(ForeignKey("patient.id"))
    user_id: Mapped[str | None] = col(ForeignKey("account.id"))
    issued_by: Mapped[str] = col(ForeignKey("account.id"))
    phone: Mapped[str]
    digest: Mapped[str | None]
    expires_at: Mapped[datetime]
    consumed_at: Mapped[datetime | None]
    revoked_at: Mapped[datetime | None]
    __table_args__ = (
        Index(
            "one_active_binding_per_record",
            "patient_id",
            unique=True,
            postgresql_where=text("revoked_at IS NULL"),
        ),
        Index(
            "one_record_per_user",
            "user_id",
            unique=True,
            postgresql_where=text("revoked_at IS NULL"),
        ),
    )


class Settings(Row):
    __tablename__ = "settings"
    data: Mapped[dict]


class Command(Row):
    __tablename__ = "command_receipt"
    user_id: Mapped[str] = col(ForeignKey("account.id"))
    fingerprint: Mapped[str]
    response: Mapped[dict]
    authorization: Mapped[dict]


class Audit(Row):
    __tablename__ = "audit"
    actor_id: Mapped[str] = col(index=True)
    role: Mapped[str]
    request_id: Mapped[str] = col(index=True)
    category: Mapped[str]
    action: Mapped[str]
    resource: Mapped[str] = col(index=True)
    reason: Mapped[str]
    changes: Mapped[list]


class Notice(Row):
    __tablename__ = "notice"
    user_id: Mapped[str] = col(ForeignKey("account.id"), index=True)
    role: Mapped[str]
    title: Mapped[str]
    content: Mapped[str | None]
    route: Mapped[str]
    patient_id: Mapped[str | None] = col(ForeignKey("patient.id"))
    publication_id: Mapped[str | None] = col(ForeignKey("publication.id"))
    round_id: Mapped[str | None] = col(ForeignKey("followup_round.id"))
    read_at: Mapped[datetime | None]
