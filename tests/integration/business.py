import asyncio
import concurrent.futures as futures, threading, json, time, secrets, uuid, httpx, os, sys, subprocess as sp
from lab import Lab, R, L

a = Lab(os.getenv("STAGE", "poc"), os.getenv("LAB_DB"))
keys = json.loads((L / (a.db + "-actors.json")).read_text())
P = keys["patient_a"]["plan"]
B = keys["patient_b"]["plan"]


def db(q):
    return a.psql(q)


def mark(k, v):
    print(k, v, flush=True)


def check(r, code=200):
    assert r.status_code == code, (r.request.url.path, code, r.status_code)
    return r.json()


class Client:
    def __init__(self, user=None):
        self.h = httpx.Client(base_url=a.base + "/api/v1/", timeout=15, trust_env=False)
        if user:
            self.k = keys[user]
            if "phone" in self.k:
                self.verify(self.send())
            else:
                self.csrf(check(self.h.post("auth/login", data=self.k)))

    def csrf(self, j):
        self.h.headers["X-CSRF-Token"] = j["csrf_token"]

    def get(self, path, code=200):
        return check(self.h.get("rad/" + path), code)

    def post(self, path, x, code=200):
        return check(self.h.post("rad/" + path, json=x), code)

    def send(self):
        ph = self.k["phone"]
        self.post("otp", dict(phone=ph), 202)
        return (L / "inbox" / ph).read_text()

    def verify(self, code, status=200):
        j = self.post("phone", dict(phone=self.k["phone"], code=code), status)
        if status == 200:
            self.csrf(j)

    def bind(self, code=200, confirm=True, ticket=None):
        return self.post("bind", dict(ticket=ticket or self.k["ticket"], confirm=confirm), code)

    def logout(self):
        check(self.h.post("auth/logout"))
        self.h.headers.pop("X-CSRF-Token")

    def change(self, act, v, status=200, **kw):
        return self.post("plans/" + str(P), cmd(act, v, **kw), status)


def cmd(action, v, **kw):
    return {"action": action, "version": v, "key": str(uuid.uuid4()), **kw}


def race(calls):
    # Hold the same plan lock until both independent HTTP transactions wait in PostgreSQL.
    gate = threading.Barrier(len(calls))
    loop = asyncio.new_event_loop()
    lock = loop.run_until_complete(a.connect())
    loop.run_until_complete(lock.execute("begin"))
    assert loop.run_until_complete(lock.fetchval("select id from plan where id=$1 for update", P)) == P

    def fire(args):
        c, x = args
        gate.wait(timeout=10)
        return c.h.post("rad/plans/" + str(P), json=x).status_code

    with futures.ThreadPoolExecutor(len(calls)) as ex:
        pending = [ex.submit(fire, x) for x in calls]
        try:
            for _ in range(35):
                n = int(
                    db(
                        "select count(*) from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query ilike '%plan%'"
                    )
                )
                if n >= len(calls):
                    break
                time.sleep(0.04)
            print("overlap_pg_waiters", n, flush=True)
            assert n >= len(calls)
        finally:
            loop.run_until_complete(lock.close())
            loop.close()
        return [f.result() for f in pending]


def blocker(table):
    db(f"""create function lab_abort_{table}() returns trigger language plpgsql as $$ begin raise exception 'synthetic rollback';end;$$;
 create trigger lab_abort before insert on {table} for each row execute function lab_abort_{table}();""")


def unblock(table):
    db(f"drop trigger lab_abort on {table};drop function lab_abort_{table}()")


def run():
    path = "plans/" + str(P)
    assert db("select count(*) from staff") == "6" and db('select count(*) from "user" where is_superuser') == "0"
    nobody = Client()
    nobody.get("staff", 401)
    mark("A01", 401)
    doctor, other, n1, n2, mgr, admin = [
        Client(k) for k in ["doctor_a", "doctor_b", "nurse_a", "nurse_b", "manager_a", "admin_a"]
    ]
    n = n1.get("staff")["uid"]
    w = n2.get("staff")["uid"]
    assert not n1.get("staff")["items"]
    other.get(path, 403)
    doctor.get("plans/" + str(B), 403)
    mark("A09", "both directions 403")
    report = doctor.get(path)["documents"][0]
    route = f"documents/{report['id']}/versions/1"
    for c in (admin, mgr, n1, other):
        c.get(route, 403)
    mark("A08", "admin, manager, nurse, other doctor=403")
    p = Client()
    p.k = keys["patient_a"]
    old = p.send()
    db("update challenge set expiry=now()-interval '1 second' where purpose='login'")
    p.verify(old, 401)
    fresh = p.send()
    p.verify(p.k["ticket"], 401)
    p.verify(fresh)
    p.verify(fresh, 401)
    p.bind(403, ticket=fresh)
    assert not p.get("session")["bound"]
    p.get("me", 403)
    mark("A03", "unbound 403")
    assert list(p.bind(confirm=False)) == ["masked"]
    p.bind()
    p.bind(409)
    mark("LOGIN", "expired, wrong purpose, replay, preview, duplicate binding")
    pb = Client("patient_b")
    pb.bind()
    p.get("plans/" + str(B), 403)
    check(p.h.post("rad/plans/" + str(B), json=cmd("ack", 0)), 403)
    mark("A02", "cross patient read/write refused")
    assert p.get("me") == []
    assert db("select count(*) from task") == "1"
    # Reproduce source-down with the control flag without replacing the continuous case.
    down = json.loads((R / "fixtures/controls/source-down.json").read_text())["source_status"]["tasks"]
    assert down == "unavailable"
    db(f"update plan set source_ok=false where id={P}")
    doctor.change("register", 0, 409)
    assert not doctor.get("staff")["items"][0]["source_ok"]
    db(f"update plan set source_ok=true where id={P}")
    mark("SOURCE", "unavailable blocked")
    blocker("audit")
    try:
        doctor.change("register", 0, 500)
    finally:
        unblock("audit")
    assert db(f"select version,(select count(*) from task),(select count(*) from command) from plan where id={P}") == "0|1|0"
    mark("C06", "trigger failure rolled back state, task, idempotency")
    x, y = cmd("register", 0), cmd("register", 0)
    statuses = race([(doctor, x), (doctor, y)])
    assert sorted(statuses) == [200, 409], statuses
    key = x if statuses[0] == 200 else y
    assert db("select count(*) from task where not closed and owner is null") == "1"
    assert db("select count(*) from audit where action='register'") == "1"
    mark("C02", statuses)
    r = doctor.post(path, key)
    assert doctor.post(path, key) == r and r["version"] == 1
    mark("C07", r)
    doctor.post(path, dict(key, message="changed"), 409)
    mark("C08", 409)
    assert db("select count(*) from task") == "2" and db("select count(*) from appointment") == "1"
    mark("C01", "T0+B1+one open")
    assert p.get("me") == []
    mark("A04", "confirmed hidden")
    mgr.change("assign", 1, target=n)
    assert not n2.get("staff")["items"] and n1.get("staff")["items"][0]["owner"] == None
    n1.get(path, 403)
    n2.get(path, 403)
    mark("A07", "summary only")
    statuses = race([(n1, cmd("sign", 2)), (n2, cmd("sign", 2))])
    assert statuses == [200, 403] and db("select owner from task where not closed") == str(n)
    mark("C03", statuses)
    n1.change("review", 3, 403)
    n1.change("publish", 3, 403)
    mark("A10", "review + publish 403")
    n1.change("offer", 3, target=w)
    n2.change("reject", 4)
    assert db("select owner from task where not closed") == str(n)
    n1.change("offer", 5, target=w)
    accept = cmd("accept", 6)
    assert n2.post(path, accept) == n2.post(path, accept)
    assert db("select count(*) from handover where state='accept'") == "1"
    mark("C04", "one accept")
    n1.change("contact", 6, 403)
    mark("A11", 403)
    doctor.change("publish", 6, 409)
    mark("C05", 409)
    doctor.change("publish", 7)
    assert pb.get("me") == []
    p.get(route, 403)
    assert set(p.get("me")[0]) == {"id", "target", "period", "revision", "version", "receipts"}
    mark("A12", "allowlisted patient DTO")
    assert race([(p, cmd("ack", 8)), (p, cmd("reschedule", 8, message="希望改期"))]) == [200, 200]
    p.logout()
    p.get("me", 401)
    mark("A05", "logout 401 plus B10")
    p = Client("patient_a")
    assert sorted(i["kind"] for i in p.get("me")[0]["receipts"]) == ["ack", "reschedule"]
    assert db("select ref,day from appointment") == "B1|2026-09-12"
    mark("C10", "ack + reschedule persisted, B1 unchanged")
    a.stop()
    a.start()
    assert db("select owner from task where not closed") == str(w) and db("select count(*) from handover") == "2"
    assert n2.get(path)["note"]
    mark("C09", "owner and two handovers")
    p.post("revoke", {})
    p.get("me", 403)
    mark("A06", "same session denied")
    print("FLOW OK")
    return doctor, mgr


if __name__ == "__main__":
    run()
