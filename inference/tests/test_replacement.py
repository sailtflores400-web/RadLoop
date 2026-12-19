import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from inference.provider import Config, infer
from inference.tests.replacement import gateway
from inference.validation import Failure, request

SAMPLES = Path(__file__).resolve().parents[1] / "examples"


class Replacement(unittest.TestCase):
    def test_all_kinds(self):
        for kind in ("schedule", "evaluation", "addendum"):
            payload = json.loads((SAMPLES / "inputs" / (kind + ".json")).read_bytes())
            answer = (SAMPLES / "responses" / (kind + ".json")).read_bytes()
            received = []

            def reply(raw, received=received, answer=answer):
                received.append(json.loads(raw))
                return 200, answer, 0

            with self.subTest(kind=kind), gateway(reply) as url:
                response = infer(
                    request(json.dumps(payload).encode()),
                    Config(provider="http", endpoint=url),
                )
                self.assertEqual(received, [payload])
                self.assertEqual(response.result.kind, kind)

    def test_boundary(self):
        req = request((SAMPLES / "inputs/schedule.json").read_bytes())
        answer = json.loads((SAMPLES / "responses/schedule.json").read_bytes())
        for number in (2, 0):
            data = json.dumps(
                dict(answer, candidates=answer["candidates"] * number)
            ).encode()
            with gateway(lambda _, reply=data: (200, reply, 0)) as url:
                result = infer(req, Config(provider="http", endpoint=url))
                self.assertEqual(len(result.result.candidates), number)
        bad_quote = (
            json.dumps(answer, ensure_ascii=False).replace("建议", "错引").encode()
        )
        for status, body, delay, error, retry in [
            (200, b"{", 0, "INVALID_JSON", False),
            (
                200,
                b'{"schemaVersion":"1.0","kind":"schedule"}',
                0,
                "INVALID_STRUCTURE",
                False,
            ),
            (200, b'{"schemaVersion":"0.0"}', 0, "UNSUPPORTED_VERSION", False),
            (200, bad_quote, 0, "QUOTE_NOT_FOUND", False),
            (200, b"", 0.18, "TIMEOUT", True),
            (429, b"", 0, "HTTP_429", True),
            (400, b"", 0, "HTTP_400", False),
            (503, b"", 0, "HTTP_503", True),
        ]:
            with (
                self.subTest(error=error),
                gateway(lambda _, reply=(status, body, delay): reply) as url,
            ):
                with self.assertRaises(Failure) as failure:
                    infer(req, Config(provider="http", endpoint=url, timeout=0.1))
                self.assertEqual(
                    (failure.exception.code, failure.exception.retryable),
                    (error, retry),
                )

    def test_cli_retries(self):
        attempts = []

        def limited(raw):
            attempts.append(raw)
            if len(attempts) == 1:
                return 429, b"", 0
            return 200, (SAMPLES / "responses/schedule.json").read_bytes(), 0

        with tempfile.TemporaryDirectory() as tmp, gateway(limited) as url:
            config = Path(tmp) / "http.toml"
            config.write_text(f'provider = "http"\nendpoint = "{url}"\nretries = 1\n')
            result = subprocess.run(
                [
                    sys.executable,
                    "-m",
                    "inference",
                    "one",
                    str(SAMPLES / "inputs/schedule.json"),
                    "--config",
                    str(config),
                ],
                cwd=SAMPLES.parents[1],
                capture_output=True,
                check=True,
            )
            self.assertEqual(json.loads(result.stdout)["status"], "located")
            self.assertEqual(len(attempts), 2)
            self.assertEqual(attempts[0], attempts[1])
