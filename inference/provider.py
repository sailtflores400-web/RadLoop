"""Shared CLI and Worker port. The default HTTP protocol remains contract 1.0."""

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

from .contract import (
    CONTRACT_VERSION,
    Record,
    Request,
    ReviewRequest,
    Validated,
    ValidatedReview,
    request_type,
)
from .sglang import (
    PROMPT_ID,
    SUPPORTED_PROMPTS,
    Transport,
    chat_content,
    chat_request,
    contract_version,
)
from .validation import Failure, request, unique, validate


class Config(Record):
    provider: Literal["off", "fixture", "http"] = "off"
    protocol: Literal["contract", "sglang"] = "contract"
    endpoint: str = ""
    model: str = Field(default="", max_length=80)
    prompt: str = Field(default="", max_length=80)
    timeout: float = Field(
        default_factory=lambda data: 60.0 if data.get("protocol") == "sglang" else 10.0,
        gt=0,
        le=300,
    )
    max_input: int = Field(default=64000, ge=1, le=1048576)
    max_output: int = Field(default=64000, ge=1, le=1048576)
    concurrency: int = Field(default=1, ge=1, le=32)
    retries: int = Field(default=2, ge=0, le=5)

    @model_validator(mode="after")
    def local(self):
        if self.protocol == "sglang" and (
            self.provider != "http"
            or not self.model.strip()
            or self.prompt not in SUPPORTED_PROMPTS
        ):
            raise ValueError(
                "SGLang requires HTTP, a served model name and the supported prompt"
            )
        if self.provider == "http":
            u = urlsplit(self.endpoint)
            if (
                u.scheme != "http"
                or u.hostname not in {"127.0.0.1", "::1"}
                or not u.port
                or (self.protocol == "sglang" and u.path != "/v1/chat/completions")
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
        # Keep existing Worker job fingerprints stable for the original protocol.
        exclude = {"protocol"} if self.protocol == "contract" else set()
        return hashlib.sha256(
            self.model_dump_json(exclude=exclude).encode()
        ).hexdigest()

    def version_for(self, kind: str):
        return (
            contract_version(self.prompt, kind)
            if self.protocol == "sglang"
            else CONTRACT_VERSION
        )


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


def _exchange(
    config: Config,
    limit: int,
    payload: bytes | None,
    observation: Transport | None = None,
) -> bytes:
    """Bound both the model list probe and each generation by a total deadline."""
    url = urlsplit(config.endpoint)
    timeout = min(config.timeout, 2.0) if payload is None else config.timeout
    conn = http.client.HTTPConnection(url.hostname, url.port, timeout=timeout)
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

        timer = Timer(max(0, timeout - (time.monotonic() - started)), interrupt)
        timer.daemon = True
        timer.start()
        if payload is None:
            conn.request("GET", "/v1/models")
        else:
            conn.request(
                "POST", url.path or "/", payload, {"Content-Type": "application/json"}
            )
            if observation is not None:
                observation.sent = True
        with conn.getresponse() as r:
            if observation is not None:
                observation.status = r.status
            if r.status != 200:
                raise Failure(
                    f"HTTP_{r.status}", r.status in (408, 429) or r.status >= 500
                )
            answer = r.read(limit + 1)
            if expired.is_set():
                raise Failure("TIMEOUT", True)
            if len(answer) > limit:
                raise Failure("OUTPUT_LIMIT")
            return answer
    except TimeoutError:
        raise Failure("TIMEOUT", True) from None
    except (OSError, http.client.HTTPException):
        raise Failure("TIMEOUT" if expired.is_set() else "UNAVAILABLE", True) from None
    finally:
        if timer is not None:
            timer.cancel()
        conn.close()


def model_status(config: Config) -> str | None:
    """Observe the advertised model without sending text or spending generation tokens."""
    if config.protocol != "sglang":
        return None
    try:
        body = json.loads(_exchange(config, 65536, None), object_pairs_hook=unique)
        models = body["data"]
        if not isinstance(models, list):
            return "UNVERIFIED"
        for entry in models:
            if isinstance(entry, dict) and entry.get("id") == config.model:
                return "READY" if entry.get("owned_by") == "sglang" else "UNVERIFIED"
        return "MODEL_MISMATCH"
    except Failure as error:
        return "UNAVAILABLE" if error.retryable else "UNVERIFIED"
    except (KeyError, TypeError, ValueError, RecursionError):
        return "UNVERIFIED"


def http_adapter(
    payload: bytes, config: Config, *, observation: Transport | None = None
) -> bytes:
    chat = config.protocol == "sglang"
    if chat:
        payload = chat_request(payload, config.model, config.prompt)
    # A JSON string can escape one byte as six. Bound the envelope separately
    # from the decoded candidate byte limit enforced by infer().
    limit = 6 * config.max_output + 8192 if chat else config.max_output
    answer = _exchange(config, limit, payload, observation)
    return chat_content(answer, config.model, observation) if chat else answer


def infer(
    req: Request | ReviewRequest,
    config: Config,
    *,
    provider: Provider | None = None,
    observation: Transport | None = None,
) -> Validated | ValidatedReview:
    """One attempt. Only the caller owns the retry budget."""
    if config.provider == "off":
        raise Failure("NOT_CONFIGURED")
    payload = req.model_dump_json().encode()
    if len(payload) > config.max_input:
        raise Failure("INPUT_LIMIT")
    start = time.monotonic()
    if provider or config.provider == "fixture":
        raw = (provider or fixture)(payload, config)
    else:
        raw = http_adapter(payload, config, observation=observation)
    if time.monotonic() - start > config.timeout:
        raise Failure("TIMEOUT", True)
    if len(raw) > config.max_output:
        raise Failure("OUTPUT_LIMIT")
    checked = validate(req, raw)
    # The downstream replacement and next-round checks require exact labels.
    # Reject a mismatched batch intact. Never relabel or silently drop a fact.
    if (
        config.protocol == "sglang"
        and config.prompt == PROMPT_ID
        and req.kind == "addendum"
        and checked.result.kind == "addendum"
    ):
        for fact in checked.result.candidates:
            if fact.target != req.target or (
                fact.next is not None and fact.next.target != req.target
            ):
                raise Failure("ADDENDUM_TARGET_MISMATCH")
    return checked
