"""Local synthetic-data workspace. Compose by default, optional native PostgreSQL 16."""

import asyncio, hashlib, os, sys, json, time, subprocess as sp, secrets, socket, signal, re, urllib.request
from pathlib import Path
import asyncpg

R = Path(__file__).resolve().parents[2]
L = R / ".local"
E = L / "evidence"
os.umask(0o077)
for d in (L, L / "inbox", E / "04_frontend/screenshots"):
    d.mkdir(exist_ok=True, parents=True)


def free(port):
    with socket.socket() as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind(("127.0.0.1", port))


def rand():
    return secrets.token_hex(24)


def run(cmd, **kw):
    return sp.run(cmd, check=True, **kw)


class Lab:
    def __init__(self, stage="poc", db=None):
        self.stage = "radloop"
        self.src = R
        self.backend = R / "backend"
        self.py = str(R / ".venv/bin/python")
        self.port = int(os.environ["API_PORT"])
        self.base = f"http://127.0.0.1:{self.port}"
        self.project = "radloop39_" + hashlib.sha256(str(R).encode()).hexdigest()[:10]
        self.db = db or "ui_demo"
        if not re.fullmatch(r"(ui|trial)[a-z0-9_]*", self.db):
            raise ValueError("local database name")
        conf = L / "config.json"
        if not conf.exists():
            with conf.open("x") as f:
                json.dump(dict(SECRET_KEY=rand(), POSTGRES_PASSWORD=rand(), LAB_OWNER=rand()), f)
        private = json.loads(conf.read_text())
        self.user = "radapp"
        self.pg = os.environ["PG_LOCAL"]
        self.env = {k: v for k, v in os.environ.items() if k in ["HOME", "LANG", "PATH", "TMPDIR", "LD_LIBRARY_PATH"]}
        self.env.update(
            POSTGRES_USER=self.user,
            POSTGRES_DB=self.db,
            POSTGRES_SERVER="127.0.0.1",
            POSTGRES_PORT=self.pg,
            ENVIRONMENT="local",
            CREATE_TABLES_ON_STARTUP="false",
            SESSION_SECURE_COOKIES="false",
            CSRF_ENABLED="true",
            CLIENT_CACHE_ENABLED="false",
            PYTHONDONTWRITEBYTECODE="1",
            PYTHONPATH=str(self.backend),
            LAB_PRIVATE=str(L),
            RAD_FIXTURES=str(R / "fixtures"),
            SECRET_KEY=private["SECRET_KEY"],
            POSTGRES_PASSWORD=private["POSTGRES_PASSWORD"],
            SESSION_BACKEND="database",
            RATE_LIMITER_BACKEND="database",
        )
        self.den = dict(os.environ, LAB_OWNER=private["LAB_OWNER"])
        self.dc = ["docker", "compose", "-p", self.project, "-f", str(R / "deploy/compose.yaml")]
        self.native = os.environ.get("RAD_PG_BIN")
        self.data = L / "pg16"

    def compose(self, *args, **kw):
        return run(self.dc + list(args), env=self.den, **kw)

    async def connect(self, db=None):
        return await asyncpg.connect(
            host="127.0.0.1", port=int(self.pg), database=db or self.db, user="labowner", password=self.den["LAB_OWNER"]
        )

    def psql(self, q, db=None):
        async def query():
            c = await self.connect(db)
            try:
                if q.lower().lstrip().startswith("select") or " returning id" in q.lower():
                    rows = await c.fetch(q)
                    return "\n".join("|".join(str(v) if v is not None else "" for v in row) for row in rows)
                await c.execute(q)
                return ""
            finally:
                await c.close()

        try:
            asyncio.get_running_loop()
        except RuntimeError:
            return asyncio.run(query())
        # Synchronous Playwright owns an event loop on this thread.
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=1) as pool:
            return pool.submit(asyncio.run, query()).result()

    def up(self):
        if self.native:
            b = Path(self.native)
            if not (self.data / "PG_VERSION").exists():
                pw = L / "pg-password"
                pw.write_text(self.den["LAB_OWNER"])
                try:
                    run(
                        [
                            b / "initdb",
                            "-D",
                            self.data,
                            "-U",
                            "labowner",
                            "--pwfile",
                            pw,
                            "-A",
                            "scram-sha-256",
                            "-E",
                            "UTF8",
                            "--locale=C",
                        ]
                    )
                finally:
                    pw.unlink()
            if sp.run([b / "pg_ctl", "-D", self.data, "status"], stdout=sp.DEVNULL).returncode:
                free(int(self.pg))
                run(
                    [b / "pg_ctl", "-D", self.data, "-l", L / "pg.log", "-o", f"-h 127.0.0.1 -k '' -p {self.pg}", "-w", "start"]
                )
        else:
            self.compose("up", "-d", "--wait", "--pull", "never")
        self.psql("select 1", "postgres")

    def halt(self):
        self.stop()
        if self.native:
            if (self.data / "postmaster.pid").exists():
                run([Path(self.native) / "pg_ctl", "-D", self.data, "-w", "stop"])
        else:
            self.compose("stop")

    def init(self):
        self.up()
        if not self.psql(f"select 1 from pg_roles where rolname='{self.user}'", "postgres"):
            self.psql(f"create role {self.user} login password '{self.env['POSTGRES_PASSWORD']}'", "postgres")
        if not self.psql(f"select 1 from pg_database where datname='{self.db}'", "postgres"):
            self.psql(f"create database {self.db} owner {self.user}", "postgres")
        print(self.psql("select current_database(),version(),(select count(*) from pg_tables where schemaname='public')"))

    def python(self, *args, **kw):
        return run([self.py, *args], env=self.env, cwd=self.backend, **kw)

    def migrate(self, *args):
        self.python("-m", "alembic", *args)

    def pidfile(self, port):
        return L / f"{self.stage}-{port}.pid"

    def alive(self, port):
        f = self.pidfile(port)
        if not f.exists():
            return
        pid, start = f.read_text().split()
        try:
            p = Path("/proc") / pid
            if (p / "stat").read_text().split()[21] != start or (p / "stat").read_text().split()[2] == "Z":
                return
            assert (p / "cwd").resolve() == self.backend and b"uvicorn" in (p / "cmdline").read_bytes()
            return int(pid)
        except (FileNotFoundError, ProcessLookupError):
            return

    def start(self, port=None):
        port = port or self.port
        if self.alive(port):
            return
        free(port)
        now = time.monotonic()
        p = sp.Popen(
            [
                self.py,
                "-m",
                "uvicorn",
                "src.interfaces.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
                "--no-access-log",
            ],
            cwd=self.backend,
            env=self.env,
            stdout=open(L / f"api-{port}.log", "ab"),
            stderr=sp.STDOUT,
            start_new_session=True,
        )
        self.pidfile(port).write_text(f"{p.pid} " + Path(f"/proc/{p.pid}/stat").read_text().split()[21])
        for _ in range(200):
            if p.poll() != None:
                raise RuntimeError("API exited")
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/health/ready", timeout=3) as h:
                    assert h.status == 200
                print("ready", self.stage, port, p.pid, round(time.monotonic() - now, 3), flush=True)
                return
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("readiness failed")

    def stop(self, port=None):
        port = port or self.port
        pid = self.alive(port)
        if pid:
            os.kill(pid, signal.SIGTERM)
            for i in range(120):
                if not self.alive(port):
                    return
                time.sleep(0.1)
            raise RuntimeError("stop timeout")


if __name__ == "__main__":
    a = Lab(db=os.getenv("LAB_DB"))
    for op in sys.argv[1:]:
        if op == "upgrade":
            a.migrate("upgrade", "head")
            a.migrate("check")
        elif op == "seed":
            a.python("-m", "scripts.seed_rad")
        elif op == "worker":
            a.python("-m", "src.modules.reports.worker")
        elif op in ("init", "up", "start", "stop", "halt"):
            getattr(a, op)()
        else:
            raise ValueError(op)
