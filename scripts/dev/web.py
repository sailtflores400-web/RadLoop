from lab import L, R, free
from pathlib import Path
import subprocess as sp, os, sys, signal, time, urllib.request

cwd = R / "frontend"
f = L / "vite.pid"


def alive():
    if not f.exists():
        return
    pid, start = f.read_text().split()
    p = Path("/proc") / pid
    try:
        if (p / "stat").read_text().split()[21] != start or (p / "stat").read_text().split()[2] == "Z":
            return
        assert (p / "cwd").resolve() == cwd and b"vite" in (p / "cmdline").read_bytes()
        return int(pid)
    except (FileNotFoundError, ProcessLookupError):
        return


if sys.argv[1] == "stop":
    if alive():
        os.kill(alive(), signal.SIGTERM)
    for _ in range(50):
        if not alive():
            break
        time.sleep(0.1)
    assert not alive()
elif not alive():
    free(int(os.environ["WEB_PORT"]))
    args = (
        ["node", "node_modules/vite/bin/vite.js"]
        + (["preview"] if sys.argv[1] == "preview" else [])

    )
    p = sp.Popen(args, cwd=cwd, stdout=open(L / "vite.log", "ab"), stderr=sp.STDOUT, start_new_session=True)
    f.write_text(f"{p.pid} " + Path(f"/proc/{p.pid}/stat").read_text().split()[21])
    for _ in range(50):
        try:
            assert urllib.request.urlopen("http://127.0.0.1:" + os.environ["WEB_PORT"] + "/").status == 200
            break
        except OSError:
            time.sleep(0.2)
    else:
        raise RuntimeError("vite not ready")
