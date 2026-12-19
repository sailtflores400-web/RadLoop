"""Exercise handoff rules without the caller's Git index or personal files."""

import json
from pathlib import Path
from unittest.mock import Mock

import pytest

from scripts import handoff, verify_acceptance


def test_untracked_sources_and_private_files(tmp_path, monkeypatch, capsys):
    public = {
        "scripts/check.sh",
        ".github/workflows/radloop.yml",
        "docs/engineering-audit.md",
        "backend/migrations/versions/0009_inference_observations.py",
        "frontend/tests/real/booking.spec.ts",
        "inference/schemas/input-1.1.json",
    }
    other = {
        "backend/private/note.py",
        "frontend/.env.local",
        "scripts/local/debug.py",
        "docs/personal.txt",
        "frontend/tests/unknown.json",
    }
    for name in public | other:
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("synthetic")
    extra = b"\0".join(name.encode() for name in sorted(public | other))
    monkeypatch.setattr(handoff, "ROOT", tmp_path)
    monkeypatch.setattr(
        handoff.subprocess, "check_output", Mock(side_effect=[b"", extra])
    )
    assert {str(p) for p in handoff.manifest()} == public
    assert "frontend/tests/unknown.json" in capsys.readouterr().err


def test_handoff_rejects_local_override_and_symlink(tmp_path, monkeypatch):
    monkeypatch.setattr(handoff, "ROOT", tmp_path)
    mode = tmp_path / "frontend/.env.production"
    mode.parent.mkdir()
    mode.write_bytes(b"override")
    source = tmp_path / "scripts/invalid.py"
    source.parent.mkdir()
    source.symlink_to(mode)
    answers = [
        b"frontend/.env.production",
        b"",
        b"original",
        b"",
        b"scripts/invalid.py",
    ]
    monkeypatch.setattr(handoff.subprocess, "check_output", Mock(side_effect=answers))
    with pytest.raises(ValueError, match="environment override"):
        list(handoff.manifest())
    with pytest.raises(ValueError, match="unexpected source"):
        list(handoff.manifest())


def test_frozen_failures_cannot_silently_become_passes():
    report = Path(__file__).resolve().parents[2] / "docs/phase3-final-results.json"
    record = json.loads(report.read_text(encoding="utf-8"))
    verify_acceptance.verify_checklist(record)
    record["cases"]["A04"]["status"] = "通过"
    with pytest.raises(ValueError, match="A04"):
        verify_acceptance.verify_checklist(record)
