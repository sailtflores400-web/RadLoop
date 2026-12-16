from sqlalchemy import DateTime, Integer, UniqueConstraint

from ..radloop.models import at, fk, pk, table, val

document = table(
    "document",
    pk(),
    fk("plan", "plan"),
    val("ref"),
    val("revision", Integer),
    val("body"),
    val("amends", nullable=True),
    at(),
    UniqueConstraint("plan", "ref", "revision"),
)
job = table(
    "job",
    pk(),
    fk("doc", "document"),
    val("state"),
    val("tries", Integer),
    val("lease", nullable=True),
    val("until", DateTime(timezone=True), True),
    val("error", nullable=True),
    val("result", nullable=True),
    at(),
    UniqueConstraint("doc"),
)
