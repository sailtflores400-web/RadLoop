import os
import secrets
from pathlib import Path

from crudauth.utils import is_cross_site
from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select

from ...infrastructure.auth.deps import CurrentPermissionsDep as Grants
from ...infrastructure.auth.deps import SessionPrincipalDep as Caller
from ...infrastructure.auth.setup import session_transport
from ...infrastructure.dependencies import AsyncSessionDep as DB
from ..user.models import User
from .shared import audit, digest, one, require, role, sql

router = APIRouter()


class Phone(BaseModel):
    phone: str = Field(pattern=r"^1[0-9]{10}$")


class Login(Phone):
    code: str = Field(min_length=6, max_length=100)


class Proof(BaseModel):
    ticket: str = Field(min_length=6, max_length=100)
    confirm: bool = False


@router.post("/otp", status_code=202)
async def send(body: Phone, request: Request, db: DB):
    require(not is_cross_site(request))
    ph = body.phone
    await sql(db, "select pg_advisory_xact_lock(hashtext(:ph))", ph=ph)
    n = await one(
        db, "select count(*) n from challenge where phone=:ph and purpose='login' and created>now()-interval '5 min'", ph=ph
    )
    require(n.n < 12, 429)
    await sql(db, "update challenge set used=true where purpose='login' and phone=:ph", ph=ph)
    code = f"{secrets.randbelow(1000000):06d}"
    await sql(
        db,
        """insert into challenge(purpose,phone,digest,expiry,tries,used)
    values('login',:ph,:d,now()+interval '3 minutes',0,false)""",
        ph=ph,
        d=digest("login" + ph + code),
    )
    await db.commit()
    (Path(os.environ["LAB_PRIVATE"]) / "inbox" / ph).write_text(code)
    return {"sent": True}


@router.post("/phone")
async def login(body: Login, request: Request, response: Response, db: DB):
    require(not is_cross_site(request))
    c = await one(
        db,
        """select * from challenge where purpose='login' and phone=:ph and not used and expiry>now() and
    tries<5 order by id desc limit 1 for update""",
        ph=body.phone,
    )
    require(c, 401)
    if not secrets.compare_digest(c.digest, digest("login" + body.phone + body.code)):
        await sql(db, "update challenge set tries=tries+1 where id=:i", i=c.id)
        await db.commit()
        require(False, 401)
    user = await db.scalar(
        select(User).where(User.id == (await one(db, "select uid from mobile where phone=:ph", ph=body.phone) or {}).get("uid"))
    )
    require(user and user.is_active, 401)
    await sql(db, "update challenge set used=true where id=:i", i=c.id)
    await db.commit()
    return await session_transport.complete_login(request, response, user, {"metadata": {"login_type": "local_otp"}})


@router.get("/session")
async def current(c: Caller, g: Grants, db: DB):
    r = role(g)
    profile = await one(db, "select alias from staff where uid=:u", u=c.user_id)
    b = await one(db, "select patient from binding where uid=:u and active", u=c.user_id)
    return dict(role=r, label=profile.alias if profile else "患者", bound=bool(b))


@router.post("/bind")
async def bind(x: Proof, c: Caller, g: Grants, db: DB):
    require(role(g) == "patient")
    ticket = await one(
        db,
        """select t.id,t.patient,p.code,t.used from challenge t join patient p on t.patient=p.id
 join mobile m on m.phone=t.phone where m.uid=:u and t.digest=:d and t.purpose='bind' and t.expiry>now() for update of t,p,m""",
        u=c.user_id,
        d=digest("bind" + x.ticket),
    )
    require(ticket)
    require(
        not ticket.used
        and not await one(db, "select id from binding where active and (patient=:p or uid=:u)", p=ticket.patient, u=c.user_id),
        409,
    )
    if not x.confirm:
        return {"masked": "**" + ticket.code[-1]}
    await sql(db, "update challenge set used=true where id=:i", i=ticket.id)
    await sql(db, "insert into binding(uid,patient,active) values(:u,:p,true)", u=c.user_id, p=ticket.patient)
    await audit(db, c.user_id, "bind", ticket.patient)
    await db.commit()
    return {"bound": True}


@router.post("/revoke")
async def revoke(c: Caller, g: Grants, db: DB):
    require(role(g) == "patient")
    b = await one(db, "update binding set active=false where uid=:u and active returning patient", u=c.user_id)
    require(b)
    await audit(db, c.user_id, "revoke", b.patient)
    await db.commit()
    return {"bound": False}
