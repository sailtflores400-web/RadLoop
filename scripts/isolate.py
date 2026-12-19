"""Temporary PostgreSQL 16. Never accept a caller-supplied database URL for tests."""

import os
import secrets
import subprocess
import time
from contextlib import contextmanager

import psycopg


@contextmanager
def postgres():
    name = "radloop-p2-" + secrets.token_hex(8)
    password = secrets.token_urlsafe(32)
    container = subprocess.check_output(
        [
            "docker",
            "run",
            "--rm",
            "--detach",
            "--name",
            name,
            "--env",
            "POSTGRES_PASSWORD",
            "--env",
            "POSTGRES_DB=radloop_test",
            "--tmpfs",
            "/var/lib/postgresql/data:rw,size=512m",
            "--publish",
            "127.0.0.1::5432",
            "postgres:16-alpine",
        ],
        env={**os.environ, "POSTGRES_PASSWORD": password},
        text=True,
    ).strip()
    try:
        result = subprocess.check_output(
            ["docker", "port", container, "5432/tcp"], text=True
        )
        port = int(result.strip().split(":")[-1])
        url = f"postgresql://postgres:{password}@127.0.0.1:{port}/radloop_test"
        for _ in range(100):
            try:
                with psycopg.connect(url, connect_timeout=2) as db:
                    assert (
                        db.execute("select current_database()").fetchone()[0]
                        == "radloop_test"
                    )
                break
            except psycopg.OperationalError:
                time.sleep(0.25)
        else:
            raise RuntimeError("isolated PostgreSQL not ready")
        yield url.replace("postgresql:", "postgresql+psycopg:")
    finally:
        subprocess.run(
            ["docker", "stop", "--time", "5", container],
            stdout=subprocess.DEVNULL,
            check=True,
        )
