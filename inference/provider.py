"""Shared CLI and Worker port. An HTTP adapter speaks the contract, not a vendor API."""

import hashlib
import http.client
import json
import socket
import time
import tomllib
from contextlib import suppress
from pathlib import Path
from threading import Event, Timer
from typing import Literal, Protocol
from urllib.parse import urlsplit

from pydantic import Field, ValidationError, model_validator

from .contract import Record, Request, Validated, request_type
from .validation import Failure, request, validate


class Config(Record):
    provider: Literal["off", "fixture", "http"] = "off"
    endpoint: str = ""
    model: str = Field(default="", max_length=80)
    prompt: str = Field(default="", max_length=80)
    timeout: float = Field(default=10.0, gt=0, le=300)
    max_input: int = Field(default=64000, ge=1, le=1048576)
    max_output: int = Field(default=64000, ge=1, le=1048576)
    concurrency: int = Field(default=1, ge=1, le=32)
    retries: int = Field(default=2, ge=0, le=5)

    @model_validator(mode="after")
    def local(self):
        if self.provider == "http":
            u = urlsplit(self.endpoint)
            if (
                u.scheme != "http"
                or u.hostname not in {"127.0.0.1", "::1"}
                or not u.port
                or u.username
                or u.password
                or u.fragment
                or u.query
            ):
                raise ValueError("isolated HTTP requires loopback URL")
        return self

    @classmethod
    def read(cls, path: str | None):
        if not path:
            return cls()
        try:
            return cls.model_validate(
                tomllib.loads(Path(path).read_text(encoding="utf-8"))
            )
        except (OSError, ValueError, ValidationError):
            raise Failure("INVALID_CONFIGURATION") from None

    def fingerprint(self):
        return hashlib.sha256(self.model_dump_json().encode()).hexdigest()


class Provider(Protocol):
    def __call__(self, payload: bytes, config: Config) -> bytes: ...


def fixture(payload: bytes, config: Config) -> bytes:
    # Match complete canonical model input. No business ID, filename or heuristic answer.
    examples = Path(__file__).with_name("examples")
    for pair in json.loads((examples / "pairs.json").read_bytes()):
        sample = request((examples / "inputs" / pair["input"]).read_bytes())
        if request_type.dump_json(sample) == payload:
            return (examples / "responses" / pair["response"]).read_bytes()
    raise Failure("NO_TEST_FIXTURE")


def http_adapter(payload: bytes, config: Config) -> bytes:
    url = urlsplit(config.endpoint)
    conn = http.client.HTTPConnection(url.hostname, url.port, timeout=config.timeout)
    started = time.monotonic()
    expired = Event()
    timer = None
    try:
        conn.connect()
        sock = conn.sock

        def interrupt():
            # HTTP/1.0 can transfer ownership of the socket to its response reader.
            expired.set()
            with suppress(OSError):
                sock.shutdown(socket.SHUT_RDWR)

        timer = Timer(max(0, config.timeout - (time.monotonic() - started)), interrupt)
        timer.daemon = True
        timer.start()
        conn.request(
            "POST", url.path or "/", payload, {"Content-Type": "application/json"}
        )
        with conn.getresponse() as r:
            if r.status != 200:
                raise Failure(
                    f"HTTP_{r.status}", r.status in (408, 429) or r.status >= 500
                )
            answer = r.read(config.max_output + 1)
            if expired.is_set():
                raise Failure("TIMEOUT", True)
            return answer
    except TimeoutError:
        raise Failure("TIMEOUT", True) from None
    except (OSError, http.client.HTTPException):
        raise Failure("TIMEOUT" if expired.is_set() else "UNAVAILABLE", True) from None
    finally:
        if timer is not None:
            timer.cancel()
        conn.close()


def infer(
    req: Request, config: Config, *, provider: Provider | None = None
) -> Validated:
    """One attempt. Only the caller owns the retry budget."""
    if config.provider == "off":
        raise Failure("NOT_CONFIGURED")
    payload = request_type.dump_json(req)
    if len(payload) > config.max_input:
        raise Failure("INPUT_LIMIT")
    call = provider or (fixture if config.provider == "fixture" else http_adapter)
    start = time.monotonic()
    raw = call(payload, config)
    if time.monotonic() - start > config.timeout:
        raise Failure("TIMEOUT", True)
    if len(raw) > config.max_output:
        raise Failure("OUTPUT_LIMIT")
    return validate(req, raw)
