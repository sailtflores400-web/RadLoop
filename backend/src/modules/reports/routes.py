import json

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ...infrastructure.auth.deps import CurrentPermissionsDep as Grants
from ...infrastructure.auth.deps import SessionPrincipalDep as Caller
from ...infrastructure.dependencies import AsyncSessionDep as DB
from ..radloop.shared import audit, one, require, role, staff_scope

router = APIRouter(tags=["Reports"])


class Document(BaseModel):
    ref: str = Field(min_length=1, max_length=40)
    revision: int = Field(ge=1)
    body: str = Field(min_length=1, max_length=8000)
    amends: str | None = None


@router.post("/documents/{pid}", status_code=202)
async def submit(pid: int, x: Document, c: Caller, g: Grants, db: DB):
    require(role(g) == "manager")
    await staff_scope(db, c.user_id, g, pid, True)
    d = await one(
        db,
        """insert into document(plan,ref,revision,body,amends) values(:p,:ref,:revision,:body,:amends) on
    conflict do nothing returning id""",
        p=pid,
        **x.model_dump(),
    )
    if not d:
        d = await one(
            db,
            """select d.id,j.id jid from document d join job j on j.doc=d.id where d.plan=:p and d.ref=:ref
    and d.revision=:revision and d.body=:body and d.amends is not distinct from :amends""",
            p=pid,
            **x.model_dump(),
        )
        require(d, 409)
        return dict(job=d.jid, doc=d.id)
    j = await one(db, "insert into job(doc,state,tries) values(:d,'queued',0) returning id", d=d.id)
    await audit(db, c.user_id, "submit", d.id)
    await db.commit()
    return dict(job=j.id, doc=d.id)


@router.get("/jobs/{jid}")
async def status(jid: int, c: Caller, g: Grants, db: DB):
    require(role(g) in ("doctor", "manager"))
    j = await one(
        db, "select j.state,j.error,j.tries,d.plan,j.result from job j join document d on d.id=j.doc where j.id=:i", i=jid
    )
    require(j)
    await staff_scope(db, c.user_id, g, j.plan)
    return dict(
        state=j.state,
        error=j.error,
        tries=j.tries,
        candidate=json.loads(j.result) if j.result and role(g) == "doctor" else None,
    )


@router.get("/documents/{doc}/versions/{rev}")
async def read(doc: int, rev: int, c: Caller, g: Grants, db: DB):
    require(role(g) == "doctor")
    d = await one(db, "select * from document where id=:i and revision=:v", i=doc, v=rev)
    require(d)
    await staff_scope(db, c.user_id, g, d.plan)
    return dict(d)
