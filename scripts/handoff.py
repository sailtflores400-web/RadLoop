"""Make and test a non-Git copy, including new, untracked implementation files."""

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]


def manifest():
    def files(*args):
        result = subprocess.check_output(["git", "ls-files", "-z", *args], cwd=ROOT)
        return {Path(os.fsdecode(x)) for x in result.split(b"\0") if x}

    tracked = files("--cached")
    extra = files("--others", "--exclude-standard")
    public_envs = {
        Path("frontend/.env.development"),
        Path("frontend/.env.production"),
        Path("frontend/.env.example"),
    }
    new_sources = {
        "alembic.ini",
        "backend/requirements.txt",
        "backend/migrations/script.py.mako",
        "inference/check.sh",
        "inference/README.md",
        "inference/requirements.txt",
        "inference/config.example.toml",
        "inference/examples/fixture.toml",
        "inference/examples/pairs.json",
        "inference/examples/batch.jsonl",
        "inference/examples/invalid/mixed.jsonl",
        "inference/examples/invalid/bad-quote.json",
        "frontend/playwright.real.config.ts",
    }

    def deliverable(path):
        name = path.as_posix()
        if name in new_sources:
            return True
        if path.suffix == ".py":
            return path.parts[0] in {"backend", "inference", "scripts"}
        if path.suffix in {".ts", ".tsx", ".css"}:
            return name.startswith(
                ("frontend/tests/", "frontend/src/", "frontend/scripts/")
            )
        if path.suffix == ".json":
            return name.startswith(
                (
                    "inference/schemas/",
                    "inference/examples/inputs/",
                    "inference/examples/responses/",
                )
            )
        return False

    for path in sorted(tracked | extra):
        if path not in tracked and not deliverable(path):
            continue
        if any(
            part.lower() in {"secrets", "private", "local", "__pycache__"}
            for part in path.parts
        ):
            continue
        if path.name.startswith(".env"):
            if path not in public_envs:
                continue
            if (ROOT / path).read_bytes() != subprocess.check_output(
                ["git", "show", "HEAD:" + path.as_posix()], cwd=ROOT
            ):
                raise ValueError("local environment override is not distributable")
        source = ROOT / path
        if (
            not source.is_file()
            or source.is_symlink()
            or not source.resolve().is_relative_to(ROOT)
        ):
            raise ValueError("unexpected source file " + str(path))
        yield path


def copy_sources(destination):
    count = 0
    for path in manifest():
        target = destination / path
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / path, target)
        count += 1
    print(f"clean copy · {count} files", flush=True)


def contents(root):
    return {
        str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest()
        for p in root.rglob("*")
        if p.is_file()
    }


def verify(cwd, standalone):
    before = contents(cwd)
    python = Path(sys.executable)
    env = {
        "PATH": str(python.parent) + os.pathsep + os.environ["PATH"],
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONNOUSERSITE": "1",
    }

    def run(*args, expected=0, output=False):
        result = subprocess.run(
            args,
            cwd=cwd,
            env=env,
            check=False,
            stdout=subprocess.PIPE if output else None,
        )
        if result.returncode != expected:
            raise RuntimeError(f"unexpected exit {result.returncode} from {args[0]}")
        return result.stdout

    run(
        python,
        "-c",
        """from pathlib import Path
import os,sys
import inference.contract as module
assert Path(module.__file__).resolve() == Path.cwd()/"inference/contract.py"
assert not ({"sqlalchemy","fastapi","backend"} & set(sys.modules))
assert not any(k.startswith(("PG","RADLOOP_","DATABASE")) for k in os.environ)
print("standalone · loaded from copy · no database configuration")""",
    )
    run("inference/check.sh")
    tests = [
        ("one", "inputs/schedule.json", 0, ["located"]),
        (
            "batch",
            "batch.jsonl",
            0,
            ["located", "located", "located", "located", "located", "not_mentioned"],
        ),
        (
            "batch",
            "invalid/mixed.jsonl",
            1,
            ["located", "UNSUPPORTED_VERSION", "located"],
        ),
        ("one", "inputs/evaluation.json", 1, ["NOT_CONFIGURED"]),
    ]
    for mode, name, code, expected in tests:
        args = (
            []
            if expected == ["NOT_CONFIGURED"]
            else ["--config", "inference/examples/fixture.toml"]
        )
        raw = run(
            python,
            "-m",
            "inference",
            mode,
            "inference/examples/" + name,
            *args,
            expected=code,
            output=True,
        )
        rows = [json.loads(line) for line in raw.splitlines()]
        actual = [row.get("status") or row["error"] for row in rows]
        assert actual == expected, (name, actual)
        assert all(row["line"] == i for i, row in enumerate(rows, 1))
        print(name, actual, "exit", code, flush=True)
    if not standalone:
        run(
            python,
            "-m",
            "pytest",
            "-q",
            "-p",
            "no:cacheprovider",
            "backend/tests/test_handoff.py",
        )
    after = contents(cwd)
    if before != after:
        changed = sorted(
            k for k in before.keys() | after.keys() if before.get(k) != after.get(k)
        )
        raise RuntimeError("verification changed the copy: " + ", ".join(changed[:4]))
    print("handoff · unchanged sources · no generated cache", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--standalone",
        action="store_true",
        help="exercise inference only, no business services",
    )
    parser.add_argument(
        "--destination",
        type=Path,
        help="optionally retain the tested files in a NEW directory outside the worktree",
    )
    args = parser.parse_args()
    with TemporaryDirectory(prefix="radloop-handoff-") as scratch:
        path = Path(scratch)
        if args.destination:
            path = args.destination.resolve()
            if path.is_relative_to(ROOT):
                parser.error("destination must be outside the worktree")
            path.mkdir(mode=0o700, exist_ok=False)
        copy_sources(path)
        verify(path, args.standalone)


if __name__ == "__main__":
    main()
