"""Run a disposable, loopback-only four-role exercise. Never reuse service URLs."""

import argparse
import os
import secrets
import signal
import socket
import subprocess
import sys
import time
from contextlib import contextmanager
from getpass import GetPassWarning, getpass
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import ProxyHandler, build_opener
from warnings import catch_warnings, simplefilter

from alembic import command
from alembic.config import Config

from backend.bootstrap import initialize
from backend.db import ROOT, engine
from inference.provider import Config as InferenceConfig
from inference.sglang import REVIEW_PROMPT_ID
from inference.validation import Failure

from .isolate import postgres


@contextmanager
def process(module, *args, pass_fds=()):
    p = subprocess.Popen(
        [sys.executable, "-m", module, *args], cwd=ROOT, pass_fds=pass_fds
    )
    try:
        yield p
    finally:
        if p.poll() is None:
            p.terminate()
            try:
                p.wait(10)
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait()


@contextmanager
def running(port, worker, *, api_only=False):
    # Bind before spawning, then hand the exact listener to Uvicorn. Never send
    # readiness probes or browser credentials to an existing local service.
    with socket.socket() as listener:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        listener.bind(("127.0.0.1", port))
        listener.listen()
        fd = listener.fileno()
        base = f"http://127.0.0.1:{listener.getsockname()[1]}"
        with process(
            "backend.server",
            "--listener",
            str(fd),
            *(["--api-only"] if api_only else []),
            pass_fds=(fd,),
        ) as p:
            listener.close()
            opener = build_opener(ProxyHandler({}))
            wait_until_ready(p, base, opener)
            if worker:
                with process("backend.worker") as w:
                    yield base, w
            else:
                yield base, None


def wait_until_ready(p, base, opener):
    for _ in range(100):
        if p.poll() is not None:
            raise RuntimeError("API startup failed")
        try:
            with opener.open(base + "/ready", timeout=1) as response:
                if response.status == 200:
                    break
        except OSError:
            time.sleep(0.1)
    else:
        raise RuntimeError("API readiness timeout")


@contextmanager
def laboratory(password, config=None):
    keys = (
        "RADLOOP_ISOLATED",
        "RADLOOP_DATABASE_URL",
        "RADLOOP_INFERENCE_CONFIG",
        "RADLOOP_TEST_RAISE",
    )
    old = {k: os.environ.get(k) for k in keys}
    with postgres() as url:
        os.environ.pop("RADLOOP_TEST_RAISE", None)
        os.environ.update(RADLOOP_ISOLATED="1", RADLOOP_DATABASE_URL=url)
        os.environ.pop("RADLOOP_INFERENCE_CONFIG", None)
        if config:
            os.environ["RADLOOP_INFERENCE_CONFIG"] = str(Path(config).resolve())
        engine.cache_clear()
        try:
            command.upgrade(Config(str(ROOT / "alembic.ini")), "head")
            initialize(
                [
                    ("manager", "虚构管理员", "ADMIN", password, ""),
                    ("doc", "虚构甲医生", "DOCTOR", password, "manager"),
                    ("docb", "虚构乙医生", "DOCTOR", password, "manager"),
                    ("nurse", "虚构甲护士", "NURSE", password, "duty"),
                    ("nurseb", "虚构乙护士", "NURSE", password, "duty"),
                ]
            )
            yield
        finally:
            engine().dispose()
            engine.cache_clear()
            for k, v in old.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v


def browser(base, password, mode, *, chrome=None):
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith(("RADLOOP_", "PG", "DATABASE"))
    }
    env.update(
        RADLOOP_TEST_BASE=base, RADLOOP_TEST_PASS=password, RADLOOP_TEST_MODE=mode
    )
    if chrome:
        env["RADLOOP_TEST_CHROME"] = str(Path(chrome).resolve())
    # Playwright can record an ARIA snapshot on failure, even with traces disabled.
    with TemporaryDirectory(prefix="radloop-browser-") as output:
        subprocess.run(
            [
                "node_modules/.bin/playwright",
                "test",
                "--config",
                "playwright.real.config.ts",
                "--output",
                output,
            ],
            cwd=ROOT / "frontend",
            env=env,
            check=True,
        )


@contextmanager
def unavailable():
    """Reserve a loopback port without listening. No existing service is touched."""
    with socket.socket() as port, TemporaryDirectory(prefix="radloop-offline-") as tmp:
        port.bind(("127.0.0.1", 0))
        path = Path(tmp) / "unavailable.toml"
        path.write_text(
            'provider = "http"\nprotocol = "sglang"\n'
            f'endpoint = "http://127.0.0.1:{port.getsockname()[1]}/v1/chat/completions"\n'
            f'model = "isolated-unavailable"\nprompt = "{REVIEW_PROMPT_ID}"\n'
            "timeout = 3.0\nretries = 1\n"
        )
        yield path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=18182)
    parser.add_argument("--config")
    parser.add_argument("--browser", action="store_true")
    parser.add_argument(
        "--chrome", help="run --browser with this visible Chrome executable"
    )
    parser.add_argument("--no-worker", action="store_true")
    parser.add_argument(
        "--unavailable",
        action="store_true",
        help="exercise manual fallback against a reserved, closed loopback endpoint",
    )
    args = parser.parse_args()
    try:
        config = InferenceConfig.read(args.config)
        mode = config.protocol if config.provider == "http" else config.provider
    except Failure:
        parser.error("invalid inference configuration")
    if args.browser and mode != "off" and args.no_worker:
        parser.error("the inference browser scenario requires a worker")
    if args.unavailable and (args.config or args.no_worker or not args.browser):
        parser.error("--unavailable requires --browser, a worker and no --config")
    if args.chrome and (not args.browser or not os.access(args.chrome, os.X_OK)):
        parser.error("--chrome needs --browser and an executable path")
    if not 1 <= args.port <= 65535:
        parser.error("invalid port")
    port = 0 if args.browser else args.port
    if args.browser:
        password = secrets.token_urlsafe(18)
    else:
        if not sys.stdin.isatty():
            parser.error("请在交互终端设置隔离口令，不接受管道或文件输入")
        with catch_warnings():
            simplefilter("error", GetPassWarning)
            try:
                password = getpass("为本次隔离员工设置临时口令（不回显，12–64 字符） ")
            except (GetPassWarning, EOFError):
                parser.error("无法隐藏输入，请在支持安全输入的终端运行")
    if not 12 <= len(password) <= 64:
        parser.error("invalid temporary password length")
    if args.unavailable:
        with (
            unavailable() as path,
            laboratory(password, path),
            running(0, True) as (base, _),
        ):
            browser(base, password, "unavailable", chrome=args.chrome)
        return
    with (
        laboratory(password, args.config),
        running(port, not args.no_worker) as (base, w),
    ):
        if args.browser:
            browser(
                base, password, "manual" if mode == "off" else mode, chrome=args.chrome
            )
        else:
            print("影迹隔离演练", base, "按 Ctrl+C 停止并释放临时库。", flush=True)
            while True:
                if w and w.poll() is not None:
                    raise RuntimeError("Worker stopped")
                time.sleep(1)


def stop(*_):
    raise KeyboardInterrupt


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, stop)
    try:
        main()
    except KeyboardInterrupt:
        pass
