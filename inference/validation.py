"""Quote validation only. No clinical inference or task reconciliation."""

import json

from pydantic import ValidationError

from .contract import (
    CONTRACT_VERSION,
    Addendum,
    Fact,
    Quote,
    Request,
    Validated,
    request_type,
    response_type,
)


class Failure(Exception):
    def __init__(self, code: str, retryable: bool = False):
        super().__init__(code)
        self.code = code
        self.retryable = retryable


def unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise Failure("DUPLICATE_FIELD")
    return obj


def parse(data: bytes, adapter):
    try:
        raw = json.loads(data.decode("utf-8"), object_pairs_hook=unique)
        if not isinstance(raw, dict) or raw.get("schemaVersion") != CONTRACT_VERSION:
            raise Failure("UNSUPPORTED_VERSION")
        return adapter.validate_json(data)
    except (ValueError, RecursionError, UnicodeError) as exc:
        if isinstance(exc, ValidationError):
            raise Failure("INVALID_STRUCTURE") from None
        raise Failure("INVALID_JSON") from None


def request(data: bytes) -> Request:
    return parse(data, request_type)


def validate(req: Request, data: bytes) -> Validated:
    out = parse(data, response_type)
    if out.kind != req.kind:
        raise Failure("KIND_MISMATCH")
    docs = {d.ref: d for d in req.documents}
    current = req.documents[-1].ref

    def locate(q: Quote):
        doc = docs.get(q.ref)
        if not doc or doc.version != q.version:
            raise Failure("WRONG_DOCUMENT")
        text = doc.text
        a, b = q.start, q.end
        if a is None:
            a = text.find(q.quote)
            if a < 0:
                raise Failure("QUOTE_NOT_FOUND")
            if text.find(q.quote, a + 1) != -1:
                raise Failure("AMBIGUOUS_QUOTE")
            b = a + len(q.quote)
        if not (0 <= a < b <= len(text)) or text[a:b] != q.quote:
            raise Failure("INVALID_SPAN")
        return q.model_copy(update={"start": a, "end": b})

    def check(f: Fact):
        if not any(q.ref == current for q in f.evidence):
            raise Failure("MISSING_CURRENT_EVIDENCE")
        changes = {"evidence": [locate(q) for q in f.evidence]}
        if isinstance(f, Addendum):
            if f.replaces.ref != req.documents[-2].ref:
                raise Failure("INVALID_REPLACEMENT")
            changes.update(
                replaces=locate(f.replaces), next=check(f.next) if f.next else None
            )
        return f.model_copy(update=changes)

    facts = [check(f) for f in out.candidates]
    return Validated(
        result=out.model_copy(update={"candidates": facts}),
        status="located" if facts else "not_mentioned",
    )
