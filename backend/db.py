import os
from functools import lru_cache
from pathlib import Path

from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

ROOT = Path(__file__).resolve().parents[1]


@lru_cache
def engine():
    url = make_url(os.environ["RADLOOP_DATABASE_URL"])
    if url.drivername != "postgresql+psycopg":
        raise RuntimeError("PostgreSQL via psycopg required")
    return create_engine(
        url,
        pool_pre_ping=True,
        hide_parameters=True,
        connect_args={"connect_timeout": 3},
    )


def ready():
    head = ScriptDirectory.from_config(
        Config(str(ROOT / "alembic.ini"))
    ).get_current_head()
    with engine().connect() as db:
        db.execute(text("SELECT 1"))
        return (
            head is not None
            and MigrationContext.configure(db).get_current_revision() == head
        )
