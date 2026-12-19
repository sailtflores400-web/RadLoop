import hashlib
import json
import unittest
from pathlib import Path

from inference.contract import NON_BLANK
from inference.provider import Config, infer, model_status
from inference.sglang import (
    LEGACY_PROMPT_ID,
    PROMPT_ID,
    REVIEW_PROMPT_ID,
    TASKS,
    Transport,
    chat_request,
)
from inference.tests.replacement import gateway
from inference.validation import Failure, request

ROOT = Path(__file__).resolve().parents[1] / "examples"
PATH = "/v1/chat/completions"


def completion(content, reason="stop", **fields):
    message = {"role": "assistant", "content": content, **fields}
    return json.dumps(
        {"choices": [{"finish_reason": reason, "message": message}]}
    ).encode()


def config(endpoint, *, prompt=PROMPT_ID, **kw):
    return Config(
        provider="http",
        protocol="sglang",
        model="local-test",
        prompt=prompt,
        endpoint=endpoint,
        **kw,
    )


class Chat(unittest.TestCase):
    def test_model_observation_does_not_send_a_generation_or_accept_wrong_model(self):
        for listing, expected in [
            (b'{"data":[{"id":"local-test","owned_by":"sglang"}]}', "READY"),
            (b'{"data":[{"id":"local-test"}]}', "UNVERIFIED"),
            (b'{"data":[]}', "MODEL_MISMATCH"),
            (b'{"data":null}', "UNVERIFIED"),
            (b"invalid", "UNVERIFIED"),
        ]:
            with (
                self.subTest(listing=listing),
                gateway(self.fail, PATH, models=listing) as url,
            ):
                self.assertEqual(model_status(config(url)), expected)
        self.assertIsNone(model_status(Config(provider="fixture")))
        req = request((ROOT / "inputs/schedule.json").read_bytes())
        body = json.loads(completion((ROOT / "responses/schedule.json").read_text()))
        body["model"] = "unrelated"
        trace = Transport()
        with (
            gateway(lambda _: (200, json.dumps(body).encode(), 0), PATH) as url,
            self.assertRaisesRegex(Failure, "WRONG_MODEL"),
        ):
            infer(req, config(url), observation=trace)
        self.assertEqual(
            (trace.sent, trace.status, trace.model_reply), (True, 200, False)
        )

    def test_review_and_recommendation_are_independent(self):
        payload = json.loads((ROOT / "inputs/addendum.json").read_text())
        original = json.loads((ROOT / "responses/addendum.json").read_text())[
            "candidates"
        ][0]
        proposal = original["next"]
        payload["documents"][-1]["text"] = proposal["evidence"][0]["quote"]
        for kind in ("evaluation", "addendum"):
            req = request(
                json.dumps(dict(payload, kind=kind, schemaVersion="1.1")).encode()
            )
            body = {
                "schemaVersion": "1.1",
                "kind": kind,
                "candidates": [],
                "recommendations": [proposal],
            }
            if kind == "addendum":
                body["withdrawals"] = []
            with (
                self.subTest(kind=kind),
                gateway(
                    lambda _, body=body: (200, completion(json.dumps(body)), 0), PATH
                ) as url,
            ):
                cfg = config(url, prompt=REVIEW_PROMPT_ID)
                out = infer(req, cfg)
                self.assertEqual(out.status, "located")
                self.assertFalse(out.result.candidates)
                self.assertEqual(out.result.recommendations[0].evidence[0].start, 0)
                with self.assertRaisesRegex(Failure, "PROMPT_VERSION_MISMATCH"):
                    infer(req, config(url))
                body["recommendations"] = [dict(proposal, target="左肺上叶结节")]
                with self.assertRaisesRegex(Failure, "TARGET_MISMATCH"):
                    infer(req, cfg)
                body["recommendations"] = [
                    dict(proposal, evidence=[original["replaces"]])
                ]
                with self.assertRaisesRegex(Failure, "MISSING_CURRENT_EVIDENCE"):
                    infer(req, cfg)
                body["recommendations"] = []
                self.assertEqual(infer(req, cfg).status, "not_mentioned")
                body["schemaVersion"] = "1.0"
                with self.assertRaisesRegex(Failure, "VERSION_MISMATCH"):
                    infer(req, cfg)

    def test_payload_and_quotes(self):
        for case in (
            "schedule",
            "formal",
            "discussion",
            "evaluation",
            "addendum",
            "empty",
        ):
            payload = json.loads((ROOT / "inputs" / f"{case}.json").read_bytes())
            answer = (ROOT / "responses" / f"{case}.json").read_text()
            seen = []

            def reply(data, answer=answer, seen=seen):
                seen.append(json.loads(data))
                return 200, completion(answer), 0

            with self.subTest(case=case), gateway(reply, PATH) as endpoint:
                req = request(json.dumps(payload).encode())
                out = infer(req, config(endpoint))
                self.assertEqual(out, infer(req, Config(provider="fixture")))
                (body,) = seen
                self.assertFalse(body["stream"])
                self.assertEqual(
                    body["chat_template_kwargs"], {"enable_thinking": False}
                )
                self.assertEqual(body["model"], "local-test")
                spec = body["response_format"]
                self.assertEqual(spec["type"], "json_schema")
                self.assertEqual(
                    spec["json_schema"]["schema"]["properties"]["kind"]["const"],
                    req.kind,
                )
                system, user = body["messages"]
                self.assertEqual(system["role"], "system")
                self.assertEqual(user["role"], "user")
                self.assertEqual(json.loads(user["content"]), payload)
                self.assertNotIn(payload["documents"][-1]["text"], system["content"])

    def test_generation_schema_preserves_other_constraints(self):
        for kind, (result, _) in TASKS.items():
            with self.subTest(kind=kind):
                payload = (ROOT / "inputs" / f"{kind}.json").read_bytes()
                original = result.model_json_schema()
                body = json.loads(chat_request(payload, "local-test"))
                schema = body["response_format"]["json_schema"]["schema"]
                quote = schema["$defs"]["Quote"]["properties"]
                self.assertNotIn("pattern", quote["quote"])
                self.assertIn("pattern", quote["ref"])
                self.assertEqual(quote["quote"]["minLength"], 1)
                self.assertEqual(quote["quote"]["maxLength"], 800)

                # Restore only the omitted pattern, then compare every field.
                def restore(node):
                    if isinstance(node, list):
                        for item in node:
                            restore(item)
                    elif isinstance(node, dict):
                        if node.get("type") == "string" and "maxLength" in node:
                            self.assertNotIn("pattern", node)
                            node["pattern"] = NON_BLANK
                        for value in node.values():
                            restore(value)

                restore(schema)
                self.assertEqual(schema, original)
                self.assertEqual(result.model_json_schema(), original)

    def test_strict_validation_after_generation(self):
        req = request((ROOT / "inputs/schedule.json").read_bytes())
        answer = json.loads((ROOT / "responses/schedule.json").read_bytes())
        for target in ("   ", "a\x00b", "x" * 801):
            answer["candidates"][0]["target"] = target
            raw = completion(json.dumps(answer))
            with (
                self.subTest(target=target),
                gateway(lambda _, raw=raw: (200, raw, 0), PATH) as endpoint,
                self.assertRaises(Failure) as exc,
            ):
                infer(req, config(endpoint))
            self.assertEqual(exc.exception.code, "INVALID_STRUCTURE")

    def test_prompt_versions_change_only_addendum_instructions(self):
        endpoint = "http://127.0.0.1:30000" + PATH
        for kind in TASKS:
            with self.subTest(kind=kind):
                raw = (ROOT / "inputs" / f"{kind}.json").read_bytes()
                old = json.loads(chat_request(raw, "local-test", LEGACY_PROMPT_ID))
                new = json.loads(chat_request(raw, "local-test", PROMPT_ID))
                old_system = old["messages"].pop(0)
                new_system = new["messages"].pop(0)
                self.assertEqual(new, old)
                self.assertEqual(new_system != old_system, kind == "addendum")
        self.assertNotEqual(
            config(endpoint).fingerprint(),
            config(endpoint, prompt=LEGACY_PROMPT_ID).fingerprint(),
        )
        with self.assertRaises(ValueError):
            config(endpoint, prompt="unsupported")

    def test_current_schedule_scope_never_relaxes_evidence_checks(self):
        for name in ("schedule", "formal"):
            with self.subTest(name=name):
                source = (ROOT / "inputs" / f"{name}.json").read_bytes()
                old = json.loads(
                    chat_request(source, "local-test", "radloop-extract-v6")
                )
                new = json.loads(chat_request(source, "local-test", REVIEW_PROMPT_ID))
                prior = old["messages"].pop(0)
                current = new["messages"].pop(0)
                self.assertEqual(old, new)
                self.assertEqual(current != prior, name == "formal")
                self.assertEqual(
                    json.loads(new["messages"][0]["content"]), json.loads(source)
                )
        self.assertIn("只抽取 d2", current["content"])
        output = json.loads((ROOT / "responses/formal.json").read_bytes())
        parent = json.loads((ROOT / "responses/schedule.json").read_bytes())
        output["candidates"].extend(parent["candidates"])
        with (
            gateway(lambda _: (200, completion(json.dumps(output)), 0), PATH) as url,
            self.assertRaisesRegex(Failure, "MISSING_CURRENT_EVIDENCE"),
        ):
            infer(request(source), config(url, prompt=REVIEW_PROMPT_ID))

    def test_addendum_rejects_mismatched_target_without_rewriting(self):
        req = request((ROOT / "inputs/addendum.json").read_bytes())
        original = json.loads((ROOT / "responses/addendum.json").read_bytes())
        for field in ("current", "next"):
            with self.subTest(field=field):
                candidate = json.loads(json.dumps(original))
                fact = candidate["candidates"][0]
                changed = fact if field == "current" else fact["next"]
                wrong = "左肺下叶结节"
                changed["target"] = wrong
                raw = completion(json.dumps(candidate))
                with gateway(lambda _, raw=raw: (200, raw, 0), PATH) as endpoint:
                    legacy = infer(req, config(endpoint, prompt=LEGACY_PROMPT_ID))
                    (returned,) = legacy.result.candidates
                    self.assertEqual(
                        returned.target if field == "current" else returned.next.target,
                        wrong,
                    )
                    with self.assertRaises(Failure) as exc:
                        infer(req, config(endpoint))
                    self.assertEqual(exc.exception.code, "ADDENDUM_TARGET_MISMATCH")
                    self.assertFalse(exc.exception.retryable)

    def test_protocol_timeout(self):
        url = "http://127.0.0.1:30000" + PATH
        self.assertEqual(config(url).timeout, 60.0)
        self.assertEqual(config(url, timeout=3.5).timeout, 3.5)
        self.assertEqual(Config(provider="http", endpoint=url).timeout, 10.0)
        self.assertEqual(Config().timeout, 10.0)
        for invalid in (0.0, 301.0, None):
            with self.subTest(timeout=invalid), self.assertRaises(ValueError):
                config(url, timeout=invalid)

    def test_closed_on_invalid_response(self):
        req = request((ROOT / "inputs/schedule.json").read_bytes())
        original = (ROOT / "responses/schedule.json").read_text()
        for raw, code in [
            (b"{}", "INVALID_GATEWAY_RESPONSE"),
            (b'{"choices":[],"choices":[]}', "DUPLICATE_FIELD"),
            (completion(original, "length"), "TRUNCATED_RESPONSE"),
            (completion(original, tool_calls=[{}]), "INVALID_GATEWAY_RESPONSE"),
            (completion(None), "INVALID_GATEWAY_RESPONSE"),
            (completion("not JSON"), "INVALID_JSON"),
            (completion(original.replace("建议", "错引")), "QUOTE_NOT_FOUND"),
            (completion("x" * 1001), "OUTPUT_LIMIT"),
            (b"x" * 15000, "OUTPUT_LIMIT"),
        ]:
            with (
                self.subTest(code=code),
                gateway(lambda _, raw=raw: (200, raw, 0), PATH) as endpoint,
            ):
                with self.assertRaises(Failure) as exc:
                    infer(req, config(endpoint, max_output=1000))
                self.assertEqual(exc.exception.code, code)
                self.assertFalse(exc.exception.retryable)

    def test_retry_classification(self):
        req = request((ROOT / "inputs/schedule.json").read_bytes())
        for status, delay, code, retry in [
            (429, 0, "HTTP_429", True),
            (400, 0, "HTTP_400", False),
            (200, 0.25, "TIMEOUT", True),
        ]:
            with (
                self.subTest(code=code),
                gateway(lambda _, s=status, d=delay: (s, b"", d), PATH) as endpoint,
            ):
                with self.assertRaises(Failure) as exc:
                    infer(req, config(endpoint, timeout=0.1))
                self.assertEqual(
                    (exc.exception.code, exc.exception.retryable), (code, retry)
                )

    def test_config_and_compatibility(self):
        for url in ("http://example.org:30000" + PATH, "http://127.0.0.1:30000/infer"):
            with self.assertRaises(ValueError):
                config(url)
        legacy = Config(
            provider="http",
            endpoint="http://127.0.0.1:30000" + PATH,
            model="local-test",
            prompt=PROMPT_ID,
        )
        old = legacy.model_dump_json(exclude={"protocol"}).encode()
        self.assertEqual(legacy.fingerprint(), hashlib.sha256(old).hexdigest())
        self.assertNotEqual(legacy.fingerprint(), config(legacy.endpoint).fingerprint())
