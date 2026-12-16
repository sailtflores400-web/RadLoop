"""Explicit lab-only seed. Never runs in application startup."""

import asyncio
import json
import os
import secrets
from pathlib import Path

from crudauth import get_password_hash_async

from src.infrastructure.database.registry import import_models
from src.infrastructure.database.session import local_session
from src.modules.radloop.shared import digest, one, sql
from src.modules.role.models import Role, RolePermission, UserRole
from src.modules.user.models import User


async def seed():
    import_models()
    root = Path(os.environ["RAD_FIXTURES"])
    case = json.loads((root / "main/01.json").read_text())
    first = case["patients"][0]
    ap = first["local_appointments"][0]
    old = first["task_register"][0]
    async with local_session() as db:
        name = os.environ["POSTGRES_DB"]
        assert name.startswith(("poc", "repro", "ui", "trial"))
        dest = Path(os.environ["LAB_PRIVATE"]) / (name + "-actors.json")
        if await one(db, "select id from department"):
            assert dest.is_file()
            print("already seeded")
            return
        keys = {}
        ids: dict[str, int] = {}

        async def add(q, **a):
            return (await one(db, q + " returning id", **a)).id

        d = await add("insert into department(name) values(:n)", n=case["department"])
        e = await add("insert into department(name) values(:n)", n="外科对照组")
        for role, aliases in dict(
            doctor=["张医生", "其他医生"],
            nurse=["李护士", "王护士"],
            manager=["科室负责人"],
            admin=["系统管理员"],
            patient=["患者甲", "患者乙"],
        ).items():
            r = Role(name=role)
            db.add(r)
            await db.flush()
            db.add(RolePermission(role_id=r.id, permission_name="rad." + role))
            for i, label in enumerate(aliases):
                alias = role + "_" + "ab"[i]
                pw = secrets.token_urlsafe(20) + "Aa7!"
                login = "e" + str(1000 + len(ids)) if role != "patient" else alias
                u = User(
                    name=label,
                    username=login,
                    email=alias + "@example.invalid",
                    hashed_password=await get_password_hash_async(pw),
                )
                db.add(u)
                await db.flush()
                ids[alias] = u.id
                db.add(UserRole(user_id=u.id, role_id=r.id))
                if role == "patient":
                    ph = "1000000000" + str(i)
                    keys[alias] = {"phone": ph, "ticket": secrets.token_urlsafe(18)}
                    await sql(db, "insert into mobile(uid,phone) values(:u,:ph)", u=u.id, ph=ph)
                else:
                    await sql(
                        db,
                        "insert into staff(uid,alias,dept) values(:u,:a,:d)",
                        u=u.id,
                        a=label,
                        d=e if alias == "doctor_b" else d,
                    )
                    keys[alias] = {"username": login, "password": pw}
        for i, k in enumerate(["patient_a", "patient_b"]):
            p = await add(
                "insert into patient(code,dept,doctor) values(:c,:d,:u)",
                c=first["patient_id"] if not i else "CONTROL",
                d=d if not i else e,
                u=ids["doctor_b" if i else "doctor_a"],
            )
            await sql(
                db,
                """insert into challenge(purpose,phone,digest,patient,expiry,tries,used)
    values('bind',:ph,:h,:p,now()+interval '1 day',0,false)""",
                ph=keys[k]["phone"],
                p=p,
                h=digest("bind" + keys[k]["ticket"]),
            )
            plan = await add(
                """insert into plan(patient,target,period,revision,state,source_ok,version) values(:p,:t,:m,1,'draft',:ok,0)""",
                p=p,
                t=ap["target"],
                m=ap["date"][:7],
                ok=case["source_status"]["tasks"] == "ok",
            )
            keys[k].update(plan=plan, patient=p)
            if i:
                continue
            await sql(db, "insert into appointment(plan,ref,day) values(:p,:r,:d)", p=plan, r=ap["id"], d=ap["date"])
            last = await add(
                """insert into plan(patient,target,period,revision,state,source_ok,version)
    values(:p,:t,:m,1,'closed',true,1)""",
                p=p,
                t=old["target"],
                m=old["month"],
            )
            await sql(db, "insert into task(plan,ref,closed,note) values(:p,:r,true,'')", p=last, r=old["id"])
            for doc in first["documents"]:
                await sql(
                    db,
                    "insert into document(plan,ref,revision,body) values(:p,:r,:v,:b)",
                    p=plan,
                    r=doc["id"],
                    v=doc["version"],
                    b=doc["text"],
                )
        dest.write_text(json.dumps(keys))
        dest.chmod(0o600)
        await db.commit()
        print("accounts", len(ids), "departments=2 seeded")


if __name__ == "__main__":
    asyncio.run(seed())
