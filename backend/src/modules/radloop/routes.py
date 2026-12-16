import json
import uuid
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ...infrastructure.auth.deps import CurrentPermissionsDep as Grants
from ...infrastructure.auth.deps import SessionPrincipalDep as Caller
from ...infrastructure.dependencies import AsyncSessionDep as DB
from .identity import router as identity
from .shared import audit, digest, one, require, role, sql, staff_scope

router = APIRouter(tags=["RadLoop"])
router.include_router(identity)


class Change(BaseModel):
    action: Literal[
        "register", "assign", "sign", "offer", "reject", "accept", "contact", "publish", "review", "ack", "reschedule"
    ]
    version: int = Field(ge=0)
    key: uuid.UUID
    target: int | None = None
    message: str = Field(default="", max_length=180)


class Visible(BaseModel):
    id: int
    period: str
    target: str
    revision: int
    version: int
    receipts: list[dict]


@router.get("/me", response_model=list[Visible])
async def visible(c: Caller, g: Grants, db: DB):
    require(role(g) == "patient")
    b = await one(db, "select patient from binding where uid=:u and active for share", u=c.user_id)
    require(b)
    rows = await sql(
        db, "select id,period,target,revision,version from plan where patient=:p and state='published' order by id", p=b.patient
    )
    return [
        dict(
            r,
            receipts=(
                await sql(db, "select kind,message from receipt where plan=:p and uid=:u order by id", p=r.id, u=c.user_id)
            )
            .mappings()
            .all(),
        )
        for r in rows.mappings()
    ]


@router.get("/staff")
async def staff(c: Caller, g: Grants, db: DB):
    r = role(g)
    require(r in ("doctor", "nurse", "manager"))
    rows = await sql(
        db,
        """select p.id,p.period,p.version,p.target,p.state,p.source_ok,x.code,t.owner,t.nominee,t.id task,
 h.recipient,a.ref appointment, o.alias responsible from staff s join patient x on x.dept=s.dept join plan p on p.patient=x.id
 left join appointment a on a.plan=p.id left join task t on t.plan=p.id and not t.closed
 left join staff o on o.uid=t.owner left join handover h on h.task=t.id and h.state='pending'
 where s.uid=:u and p.state<>'closed' and (:r<>'doctor' or x.doctor=:u)
 and (:r<>'nurse' or :u in(t.owner,t.nominee,h.recipient)) order by p.id""",
        u=c.user_id,
        r=r,
    )
    nurses = await sql(
        db,
        """select s.uid,s.alias from staff s join user_roles ur on ur.user_id=s.uid join role_permissions
    rp on rp.role_id=ur.role_id
 join "user" u on u.id=s.uid where not u.is_deleted and rp.permission_name='rad.nurse' and s.dept=(select
    dept from staff where uid=:u) and s.uid<>:u order by s.uid""",
        u=c.user_id,
    )
    return {"uid": c.user_id, "items": [dict(row) for row in rows.mappings()], "nurses": [dict(n) for n in nurses.mappings()]}


@router.get("/plans/{pid}")
async def detail(pid: int, c: Caller, g: Grants, db: DB):
    p = await staff_scope(db, c.user_id, g, pid)
    r = role(g)
    if r == "nurse":
        t = await one(db, "select note from task where plan=:p and owner=:u and not closed", p=pid, u=c.user_id)
        require(t)
        return dict(code=p.code, note=t.note)
    require(r == "doctor")
    return dict(
        code=p.code,
        target=p.target,
        period=p.period,
        state=p.state,
        documents=[
            dict(x) for x in (await sql(db, "select id,ref,revision from document where plan=:p order by id", p=pid)).mappings()
        ],
    )


@router.post("/plans/{pid}")
async def change(pid: int, x: Change, c: Caller, g: Grants, db: DB):
    u = c.user_id
    r = role(g)
    a = x.action
    allowed = {
        "doctor": ["register", "publish", "review"],
        "manager": ["assign"],
        "nurse": ["sign", "offer", "reject", "accept", "contact"],
        "patient": ["ack", "reschedule"],
    }
    require(a in allowed.get(r, []))
    if r == "patient":
        p = await one(
            db,
            """select p.* from plan p join binding b on b.patient=p.patient where p.id=:p and b.active and
    b.uid=:u and p.state='published' for update of p,b""",
            p=pid,
            u=u,
        )
        require(p)
    else:
        p = await staff_scope(db, u, g, pid, True)
    params = dict(u=u, p=pid, k=str(x.key))
    fp = digest(x.model_dump_json())
    prev = await one(db, "select * from command where uid=:u and plan=:p and key=:k", **params)
    if prev:
        require(prev.fingerprint == fp, 409)
        return json.loads(prev.result)
    t = await one(db, "select * from task where plan=:p and not closed", p=pid)
    if a in ("offer", "contact"):
        require(t and t.owner == u)
    if a == "sign":
        require(t and t.nominee == u)
    require(p.version == x.version and p.state != "closed", 409)
    if a in ("assign", "offer"):
        require(
            t
            and x.target
            and x.target != u
            and await one(
                db,
                """select s.uid from staff s join user_roles ur on ur.user_id=s.uid join role_permissions
    rp on rp.role_id=ur.role_id join "user" v on v.id=s.uid
     where s.uid=:n and s.dept=:d and not v.is_deleted and rp.permission_name='rad.nurse'""",
                n=x.target,
                d=p.dept,
            )
        )
    state = p.state
    if a == "register":
        require(
            not t and p.source_ok and state == "draft" and await one(db, "select id from appointment where plan=:p", p=pid), 409
        )
        await sql(
            db, "insert into task(plan,ref,closed,note) values(:p,:ref,false,'内部履职备注')", p=pid, ref=str(uuid.uuid4())
        )
        state = "confirmed"
    elif a == "assign":
        require(not t.owner and not t.nominee, 409)
        await sql(db, "update task set nominee=:n where id=:i", n=x.target, i=t.id)
    elif a == "sign":
        require(not t.owner, 409)
        await sql(db, "update task set owner=:u,nominee=null where id=:i", u=u, i=t.id)
    elif a == "offer":
        h = await one(
            db,
            "insert into handover(task,sender,recipient,state) values(:i,:u,:n,'pending') on conflict do nothing returning id",
            i=t.id,
            u=u,
            n=x.target,
        )
        require(h, 409)
    elif a in ("reject", "accept"):
        require(t, 409)
        h = await one(
            db,
            "update handover set state=:s where task=:i and recipient=:u and state='pending' and sender=:o returning id",
            s=a,
            i=t.id,
            u=u,
            o=t.owner,
        )
        require(h)
        if a == "accept":
            await sql(db, "update task set owner=:u where id=:i", u=u, i=t.id)
    elif a == "publish":
        require(state == "confirmed", 409)
        state = "published"
    elif a in ("ack", "reschedule", "contact"):
        await sql(db, "insert into receipt(plan,uid,kind,message) values(:p,:u,:a,:m)", p=pid, u=u, a=a, m=x.message)
    elif a == "review":
        proof = await one(
            db,
            """select j.result from job j join document d on d.id=j.doc where d.id=:i and d.plan=:p and j.state='succeeded'
    and not exists(select 1 from document n where n.plan=d.plan and n.ref=d.ref and n.revision>d.revision)""",
            i=x.target,
            p=pid,
        )
        require(t and proof and json.loads(proof.result)["support"] == "support", 409)
        await sql(db, "update task set closed=true where id=:i", i=t.id)
        state = "closed"
    # Independent receipts commute. They never advance the clinical revision.
    v = p.version + int(a not in ("ack", "reschedule", "contact"))
    await sql(db, "update plan set version=:v,state=:s where id=:p", v=v, s=state, p=pid)
    result = {"version": v, "action": a, "state": state}
    await audit(db, u, a, pid, json.dumps([p.version, v, x.target]))
    await sql(
        db,
        "insert into command(uid,plan,key,fingerprint,result) values(:u,:p,:k,:f,:res)",
        **params,
        f=fp,
        res=json.dumps(result),
    )
    await db.commit()
    return result
