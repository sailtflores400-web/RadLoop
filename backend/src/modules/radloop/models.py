"""SQLAlchemy Core tables on Fastro metadata. A plan row is one revision."""

from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Index, Integer, String, Table, UniqueConstraint, func, text

from ...infrastructure.database.session import Base


def table(name, *cols):
    return Table(name, Base.metadata, *cols)


def pk():
    return Column("id", Integer, primary_key=True)


def fk(name, target, nullable=False):
    return Column(name, Integer, ForeignKey(target + ".id"), nullable=nullable)


def val(name, t=String, nullable=False):
    return Column(name, t, nullable=nullable)


def at():
    return Column("created", DateTime(timezone=True), server_default=func.now(), nullable=False)


department = table("department", pk(), val("name"))
staff = table("staff", pk(), fk("uid", "user"), fk("dept", "department"), val("alias"), UniqueConstraint("uid"))
patient = table("patient", pk(), val("code"), fk("dept", "department"), fk("doctor", "user"), UniqueConstraint("dept", "code"))
mobile = table("mobile", pk(), fk("uid", "user"), val("phone"), UniqueConstraint("phone"), UniqueConstraint("uid"))
binding = table("binding", pk(), fk("uid", "user"), fk("patient", "patient"), val("active", Boolean), at())
for key in ("uid", "patient"):
    Index("one_binding_" + key, binding.c[key], unique=True, postgresql_where=text("active"))
challenge = table(
    "challenge",
    pk(),
    val("purpose"),
    val("phone"),
    val("digest"),
    fk("patient", "patient", True),
    val("expiry", DateTime(timezone=True)),
    val("tries", Integer),
    val("used", Boolean),
    at(),
    UniqueConstraint("digest"),
)
plan = table(
    "plan",
    pk(),
    fk("patient", "patient"),
    val("target"),
    val("period"),
    val("revision", Integer),
    val("state"),
    val("source_ok", Boolean),
    val("version", Integer),
    UniqueConstraint("patient", "target", "period", "revision"),
)
appointment = table("appointment", pk(), fk("plan", "plan"), val("ref"), val("day"), UniqueConstraint("plan"))
task = table(
    "task",
    pk(),
    fk("plan", "plan"),
    val("ref"),
    fk("nominee", "user", True),
    fk("owner", "user", True),
    val("closed", Boolean),
    val("note"),
)
Index("one_open_task", task.c.plan, unique=True, postgresql_where=text("NOT closed"))
handover = table("handover", pk(), fk("task", "task"), fk("sender", "user"), fk("recipient", "user"), val("state"), at())
Index("one_offer", handover.c.task, unique=True, postgresql_where=text("state='pending'"))
receipt = table("receipt", pk(), fk("plan", "plan"), fk("uid", "user"), val("kind"), val("message"), at())
audit = table("audit", pk(), fk("uid", "user"), val("action"), val("subject"), val("detail"), at())
command = table(
    "command",
    pk(),
    fk("uid", "user"),
    fk("plan", "plan"),
    val("key"),
    val("fingerprint"),
    val("result"),
    UniqueConstraint("uid", "plan", "key"),
)
