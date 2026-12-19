"""Quote validation only. No clinical inference or task reconciliation."""

import json

from pydantic import ValidationError

from .contract import (
    FORMATS,
    REVIEW_VERSION,
    Addendum,
    Correction,
    Fact,
    Quote,
    Request,
    ReviewRequest,
    ReviewResult,
    SupplementResult,
    Validated,
    ValidatedReview,
    Withdrawal,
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


def parse(data: bytes, *, response_to=None):
    try:
        raw = json.loads(data.decode("utf-8"), object_pairs_hook=unique)
        version = raw.get("schemaVersion") if isinstance(raw, dict) else None
        if not isinstance(version, str) or version not in FORMATS:
            raise Failure("UNSUPPORTED_VERSION")
        if response_to is not None and response_to != version:
            raise Failure("VERSION_MISMATCH")
        adapter = FORMATS[version][0 if response_to is None else 1]
        return adapter.validate_json(data)
    except (ValueError, RecursionError, UnicodeError) as exc:
        if isinstance(exc, ValidationError):
            raise Failure("INVALID_STRUCTURE") from None
        raise Failure("INVALID_JSON") from None


def request(data: bytes) -> Request | ReviewRequest:
    return parse(data)


def validate(req: Request | ReviewRequest, data: bytes) -> Validated | ValidatedReview:
    out = parse(data, response_to=req.schemaVersion)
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

    def check(f: Fact | Withdrawal):
        if req.schemaVersion == REVIEW_VERSION and f.target != req.target:
            raise Failure("TARGET_MISMATCH")
        if not any(q.ref == current for q in f.evidence):
            raise Failure("MISSING_CURRENT_EVIDENCE")
        changes = {"evidence": [locate(q) for q in f.evidence]}
        if isinstance(f, (Correction, Withdrawal)):
            if f.replaces.ref != req.documents[-2].ref:
                raise Failure("INVALID_REPLACEMENT")
            changes["replaces"] = locate(f.replaces)
        if isinstance(f, Addendum):
            changes["next"] = check(f.next) if f.next else None
        return f.model_copy(update=changes)

    collections = {"candidates": [check(f) for f in out.candidates]}
    if isinstance(out, (ReviewResult, SupplementResult)):
        collections["recommendations"] = [check(s) for s in out.recommendations]
    if isinstance(out, SupplementResult):
        collections["withdrawals"] = [check(w) for w in out.withdrawals]
    return FORMATS[req.schemaVersion][2](
        result=out.model_copy(update=collections),
        status="located" if any(collections.values()) else "not_mentioned",
    )
