import copy
import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
from time import monotonic
from unittest.mock import patch

from inference.__main__ import schemas
from inference.provider import Config, infer
from inference.tests.http_server import serve
from inference.validation import Failure, request, validate

ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = ROOT / "examples"


def read(path):
    return (EXAMPLES / path).read_bytes()


def encoded(data):
    return json.dumps(data, ensure_ascii=False).encode()


class Boundary(unittest.TestCase):
    def setUp(self):
        self.req = request(read("inputs/schedule.json"))
        self.raw = json.loads(read("responses/schedule.json"))

    def test_independent(self):
        # Test imports in an empty process, including when a test runner has already loaded the API.
        code = """import os,sys
from unittest.mock import patch
from pathlib import Path
with patch("socket.socket.connect", side_effect=AssertionError):
    import inference.contract as contract
    import inference.provider
    assert Path(contract.__file__).resolve() == Path.cwd() / "inference" / "contract.py"
    assert not ({"fastapi", "sqlalchemy", "backend"} & set(sys.modules))
    assert not any(k.startswith(("RADLOOP_", "PG", "DATABASE")) for k in os.environ)
"""
        subprocess.run(
            [sys.executable, "-c", code],
            cwd=ROOT.parent,
            env={"PYTHONDONTWRITEBYTECODE": "1", "PYTHONNOUSERSITE": "1"},
            check=True,
        )
        with patch("socket.socket.connect", side_effect=AssertionError):
            for name, data in schemas():
                self.assertEqual((ROOT / "schemas" / name).read_text(), data)
            for raw in read("batch.jsonl").splitlines():
                req = request(raw)
                result = infer(req, Config(provider="fixture"))
                self.assertEqual(req.kind, result.result.kind)
                if not result.result.candidates:
                    self.assertEqual(result.status, "not_mentioned")
        with self.assertRaisesRegex(Failure, "NOT_CONFIGURED"):
            infer(self.req, Config())

    def test_strict_structure(self):
        for code, extra in [
            ("INVALID_STRUCTURE", {"decision": "done"}),
            ("UNSUPPORTED_VERSION", {"schemaVersion": "2"}),
        ]:
            with self.assertRaisesRegex(Failure, code):
                validate(self.req, encoded({**self.raw, **extra}))
        payload = self.req.model_dump(mode="json")
        for extra in ("patientId", "expected", "ledger", "plan", "role"):
            with self.assertRaises(Failure):
                request(encoded({**payload, extra: "test"}))
        payload["documents"].append(
            {"ref": "d2", "version": 1, "date": "2000-01-01", "text": "过去"}
        )
        with self.assertRaises(Failure):
            request(encoded(payload))
        with self.assertRaisesRegex(Failure, "QUOTE_NOT_FOUND"):
            validate(
                request(read("inputs/evaluation.json")), read("invalid/bad-quote.json")
            )

    def test_codepoints(self):
        payload = self.req.model_dump(mode="json")
        payload["documents"][0]["text"] = "🫁甲\n句。句。"
        req = request(encoded(payload))
        q = self.raw["candidates"][0]["evidence"][0]
        q.update(quote="甲\n句")
        span = validate(req, encoded(self.raw)).result.candidates[0].evidence[0]
        self.assertEqual((span.start, span.end), (1, 4))
        q.update(quote="句。")
        with self.assertRaisesRegex(Failure, "AMBIGUOUS"):
            validate(req, encoded(self.raw))
        q.update(start=5, end=7)
        validate(req, encoded(self.raw))
        for change in [
            {"start": 6},
            {"end": 9},
            {"ref": "d2"},
            {"version": 2},
            {"quote": "伪造"},
            {"start": -1},
            {"end": None},
        ]:
            with self.subTest(change=change), self.assertRaises(Failure):
                changed = copy.deepcopy(self.raw)
                changed["candidates"][0]["evidence"][0].update(change)
                validate(req, encoded(changed))

    def test_no_invalid_unicode_in_model_output(self):
        for text in ["甲\x00乙", "甲\ud800乙"]:
            with (
                self.subTest(text=ascii(text)),
                self.assertRaisesRegex(Failure, "INVALID_STRUCTURE"),
            ):
                self.raw["candidates"][0]["qualifiers"] = [text]
                validate(self.req, json.dumps(self.raw).encode())

    def test_http(self):
        for status, data, wait, code, retry in [
            (200, b"{", 0, "INVALID_JSON", False),
            (200, b'{"schemaVersion":"1.0"}', 0, "INVALID_STRUCTURE", False),
            (200, b'{"schemaVersion":"2.0"}', 0, "UNSUPPORTED_VERSION", False),
            (
                200,
                encoded(self.raw).replace("对照".encode(), b"bad"),
                0,
                "QUOTE_NOT_FOUND",
                False,
            ),
            (429, b"", 0, "HTTP_429", True),
            (403, b"", 0, "HTTP_403", False),
            (500, b"", 0, "HTTP_500", True),
            (200, b"", 0.15, "TIMEOUT", True),
        ]:
            with (
                self.subTest(code=code),
                serve(lambda _, reply=(status, data, wait): reply) as url,
            ):
                with self.assertRaises(Failure) as cm:
                    infer(self.req, Config(provider="http", endpoint=url, timeout=0.08))
                self.assertEqual(
                    (cm.exception.code, cm.exception.retryable), (code, retry)
                )
        for count in [0, 2]:
            data = encoded(dict(self.raw, candidates=self.raw["candidates"] * count))
            with serve(lambda _, reply=data: (200, reply, 0)) as url:
                result = infer(self.req, Config(provider="http", endpoint=url))
                self.assertEqual(len(result.result.candidates), count)
        with serve() as url:
            for raw in read("batch.jsonl").splitlines():
                infer(request(raw), Config(provider="http", endpoint=url))

    def test_slow_chunks_are_bounded_by_total_deadline(self):
        # Per-read timeouts never fire if the service streams a few bytes periodically.
        with serve(chunk_delay=0.03) as url:
            started = monotonic()
            with self.assertRaisesRegex(Failure, "TIMEOUT"):
                infer(self.req, Config(provider="http", endpoint=url, timeout=0.12))
            self.assertLess(monotonic() - started, 0.45)

    def test_limits(self):
        for change in [{"max_input": 1}, {"max_output": 1}]:
            with self.assertRaisesRegex(Failure, "LIMIT"):
                infer(self.req, Config(provider="fixture", **change))

    def test_batch_exit(self):
        res = subprocess.run(
            [
                sys.executable,
                "-m",
                "inference",
                "batch",
                str(EXAMPLES / "invalid/mixed.jsonl"),
                "--config",
                str(EXAMPLES / "fixture.toml"),
            ],
            env={
                "PATH": os.defpath,
                "PYTHONDONTWRITEBYTECODE": "1",
                "PYTHONNOUSERSITE": "1",
            },
            cwd=ROOT.parent,
            capture_output=True,
            check=False,
        )
        self.assertEqual(res.returncode, 1)
        self.assertEqual(
            [json.loads(r)["ok"] for r in res.stdout.splitlines()], [True, False, True]
        )

    def test_addendum_replaces_parent_not_comparison(self):
        original = json.loads(read("inputs/addendum.json"))
        comparison = json.loads(read("inputs/schedule.json"))["documents"][0]
        original["documents"].insert(0, dict(comparison, ref="d3"))
        raw = json.loads(read("responses/addendum.json"))
        raw["candidates"][0]["replaces"] = {
            "ref": "d3",
            "version": 1,
            "quote": comparison["text"],
        }
        with self.assertRaisesRegex(Failure, "INVALID_REPLACEMENT"):
            validate(request(encoded(original)), encoded(raw))
