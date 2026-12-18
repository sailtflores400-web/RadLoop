"""The local exercise must own its listener. Reject ambiguous writes before dispatch."""

import json
import os
import secrets
import socket
from contextlib import nullcontext
from unittest.mock import Mock

import pytest

from scripts import demo

from .conftest import person


def test_unknown_local_port_is_never_probed(monkeypatch):
    spawned = Mock(
        side_effect=AssertionError("started a process before owning the port")
    )
    monkeypatch.setattr(demo, "process", spawned)
    with socket.socket() as occupied:
        occupied.bind(("127.0.0.1", 0))
        occupied.listen()
        with pytest.raises(OSError), demo.running(occupied.getsockname()[1], False):
            pytest.fail("the occupied address was accepted")
    spawned.assert_not_called()


def test_restore_callers_environment_on_failure(monkeypatch):
    fake_environment = {
        "RADLOOP_DATABASE_URL": "not-a-connection",
        "RADLOOP_INFERENCE_CONFIG": "unused",
        "RADLOOP_ISOLATED": "0",
    }
    for k, v in fake_environment.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setattr(demo, "postgres", lambda: nullcontext("temporary"))
    monkeypatch.setattr(demo, "engine", Mock())
    monkeypatch.setattr(demo.command, "upgrade", Mock())
    monkeypatch.setattr(demo, "initialize", Mock())
    with (
        pytest.raises(RuntimeError, match="fixture interruption"),
        demo.laboratory(secrets.token_urlsafe(16)),
    ):
        assert os.environ["RADLOOP_DATABASE_URL"] == "temporary"
        assert "RADLOOP_INFERENCE_CONFIG" not in os.environ
        raise RuntimeError("fixture interruption")
    assert all(os.environ.get(k) == v for k, v in fake_environment.items())


def test_invalid_or_ambiguous_json_never_changes_records(doctor):
    body = json.dumps(person(), ensure_ascii=False)
    headers = {
        "Authorization": "Bearer " + doctor.token,
        "Content-Type": "application/json",
        "Idempotency-Key": secrets.token_hex(12),
    }
    for invalid in [
        body[:-1] + ',"age":30}',
        body[:-1] + ',"age":NaN}',
        "[" * 1200 + "0" + "]" * 1200,
    ]:
        res = doctor.api.post(
            "/api/v1/patients", headers=headers, content=invalid.encode()
        )
        assert res.status_code == 422
        assert res.json()["code"] == "INVALID_JSON"
    assert doctor.get("/patients")["total"] == 0


def test_cookies_not_auth_and_writes_need_command_identity(doctor):
    path = "/api/v1/patients"
    assert (
        doctor.api.get(path, headers={"Cookie": "session=" + doctor.token}).status_code
        == 401
    )
    response = doctor.api.post(
        path, headers={"Authorization": "Bearer " + doctor.token}, json=person()
    )
    assert (
        response.status_code == 422 and response.headers["cache-control"] == "no-store"
    )
    assert doctor.get("/patients")["total"] == 0


def test_terminal_password_never_falls_back_to_piped_input(monkeypatch):
    import sys

    monkeypatch.setattr(sys, "argv", ["demo"])
    monkeypatch.setattr(sys.stdin, "isatty", lambda: False)
    monkeypatch.setattr(
        demo,
        "getpass",
        Mock(side_effect=AssertionError("cannot read passwords from redirected stdin")),
    )
    with pytest.raises(SystemExit) as error:
        demo.main()
    assert error.value.code == 2


def test_browser_failure_has_no_persistent_page_context(monkeypatch):
    from pathlib import Path

    outputs = []

    def fail(command, *, cwd, env, check):
        assert "--output" in command
        output = Path(command[command.index("--output") + 1])
        assert output.is_dir() and not output.is_relative_to(cwd)
        assert not any(
            k.startswith(("PG", "DATABASE", "RADLOOP_DATABASE")) for k in env
        )
        assert env["RADLOOP_TEST_PASS"] not in command and check
        outputs.append(output)
        (output / "error-context.md").write_text("synthetic failure")
        raise RuntimeError("interrupted browser")

    monkeypatch.setattr(demo.subprocess, "run", fail)
    for _ in range(2):
        with pytest.raises(RuntimeError, match="interrupted browser"):
            demo.browser("http://127.0.0.1:18000", secrets.token_urlsafe(16), "manual")
        assert not outputs[-1].exists()
    assert outputs[0] != outputs[1]
