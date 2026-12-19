"""Shared row identity and explicit presentation helpers."""

import re
from datetime import UTC, date, datetime
from typing import ClassVar
from uuid import uuid4

from sqlalchemy import DateTime, MetaData
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


def now():
    return datetime.now(UTC)


def uid():
    return uuid4().hex


def camel(field):
    return re.sub(r"_([a-z])", lambda m: m.group(1).upper(), field)


def value(v):
    return v.isoformat() if isinstance(v, date) else v


class Base(DeclarativeBase):
    metadata = MetaData(
        naming_convention={
            "ix": "ix_%(table_name)s_%(column_0_N_name)s",
            "uq": "uq_%(table_name)s_%(column_0_N_name)s",
            "fk": "fk_%(table_name)s_%(column_0_N_name)s_%(referred_table_name)s",
            "pk": "pk_%(table_name)s",
        }
    )
    type_annotation_map: ClassVar = {
        datetime: DateTime(timezone=True),
        list: JSONB,
        dict: JSONB,
    }


class Row(Base):
    __abstract__ = True
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    version: Mapped[int] = mapped_column(default=1)
    created_at: Mapped[datetime] = mapped_column(default=now)
    updated_at: Mapped[datetime] = mapped_column(default=now)

    def ref(self):
        return {"id": self.id, "version": self.version}

    def fields(self, fields=""):
        return {camel(k): value(getattr(self, k)) for k in fields.split()}

    def view(self, fields=""):
        return {
            **self.fields("id version created_at updated_at"),
            **self.fields(fields),
        }
