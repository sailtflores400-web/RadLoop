import subprocess as sp, os, json, time
from business import a, Client, P, R, db, blocker, unblock, mark

mgr = Client("manager_a")
doc = Client("doctor_a")


def submit(x, code=202):
    return mgr.post(f"documents/{P}", x, code)


def report(index):
    x = json.loads((R / f"fixtures/main/0{index}.json").read_text())["document"]
    return dict(ref=x["id"], body=x["text"], revision=x["version"], amends=x.get("amends"))


def worker(delay=0, fail=False):
    env = dict(a.env, LAB_PAUSE=str(delay))
    if fail:
        env["LAB_FAIL"] = "1"
    return sp.Popen([a.py, "-u", "-m", "src.modules.reports.worker"], env=env, cwd=a.backend, stdout=sp.PIPE, text=True)


def claim(p):
    for line in p.stdout:
        if line.startswith("CLAIM"):
            print(line.strip(), flush=True)
            assert int(line.split()[1]) == p.pid
            return
    raise RuntimeError("no claim")


def end(p, expected):
    out = p.communicate(timeout=30)[0].strip()
    print(out.splitlines()[-1], flush=True)
    assert p.returncode == 0 and out.endswith(expected)


def job(j):
    return doc.get("jobs/" + str(j["job"]))


def expire(j):
    db(f"update job set until=now()-interval '1 second' where id={j['job']}")


def go():
    r = report(2)
    s = report(3)
    blocker("job")
    try:
        submit(r, 500)
    finally:
        unblock("job")
    assert db("select count(*) from document") == "2" and db("select count(*) from job") == "0"
    j = submit(r)
    assert db("select count(*) from document d join job j on j.doc=d.id where state='queued'") == "1"
    mark("W01", "failed insert rollback + 202 one pair")
    first = worker(5)
    claim(first)
    assert job(j)["state"] == "running"
    mark("W02", f"api={a.alive(a.port)} worker={first.pid}")
    mark("W03", "running")
    assert db("select count(*) from pg_stat_activity where datname=current_database() and state='idle in transaction'") == "0"
    assert db(f"select id from job where id={j['job']} for update nowait") == str(j["job"])
    mark("W04", "nowait lock acquired, idle in transaction=0")
    second = worker()
    end(second, "IDLE")
    end(first, "succeeded")
    assert job(j)["tries"] == 1
    mark("W08", "two processes one claim")
    assert job(j)["candidate"]["support"] == "insufficient"
    assert mgr.get("jobs/" + str(j["job"]))["candidate"] is None
    doc.change("review", 8, 409, target=j["doc"])
    assert db("select count(*) from task where not closed") == "1"
    mark("W05", "simulation insufficient, task retained")
    h = submit(s)
    old = worker(6)
    claim(old)
    expire(h)
    other = worker()
    end(other, "succeeded")
    end(old, "discarded")
    ev = job(h)["candidate"]
    assert ev["mode"] == "simulation" and ev["support"] == "support" and s["body"][ev["start"] : ev["end"]] == ev["quote"]
    assert db("select count(*) from plan where state='pending' and period='2027-03'") == "1"
    assert db("select count(*) from task where not closed") == "1"
    assert doc.get(f"documents/{j['doc']}/versions/1")["body"] == r["body"]
    assert doc.get(f"documents/{h['doc']}/versions/1")["amends"] == r["ref"]
    doc.change("review", 8, target=h["doc"])
    assert submit(s) == h
    assert db("select count(*) from audit where action='review'") == "1"
    assert db("select count(*) from task where not closed") == "0"
    mark("REVIEW", "R2 retained, S1 exact quote, next pending before confirmation, 1 review")
    bad = submit(dict(ref="failure", revision=1, body="虚构失败输入"))
    for i in range(3):
        end(worker(fail=True), "queued" if i < 2 else "failed")
    assert job(bad)["state"] == "failed" and job(bad)["error"] and job(bad)["tries"] == 3
    mark("W06", "failed after 3")
    retry = submit(dict(ref="recover", revision=1, body="无关文本"))
    dead = worker(60)
    claim(dead)
    dead.terminate()
    dead.wait(timeout=10)
    expire(retry)
    end(worker(), "succeeded")
    assert job(retry)["tries"] == 2
    mark("W10", "terminated then lease recovered")
    assert db(f"select count(*) from job where doc={retry['doc']} and result is not null") == "1"
    mark("W07", "retry result=1")
    v = submit(dict(ref="version", revision=1, body="初稿"))
    late = worker(2)
    claim(late)
    v2 = submit(dict(ref="version", revision=2, body="更新"))
    end(late, "failed")
    end(worker(), "succeeded")
    assert job(v)["error"] == "superseded" and not job(v)["candidate"] and job(v2)["candidate"]
    mark("W09", "expired discarded + superseded revision denied")
    print(db("select id,state,tries,error,result is not null from job order by id"))
    print(db("select action,count(*) from audit group by action order by action"))
    print("WORKER OK")


if __name__ == "__main__":
    go()
