"""One local simulated attempt per invocation. No remote inference."""

import asyncio
import json
import os
import re
import secrets

from ...infrastructure.database.session import local_session
from ..radloop.shared import one, sql


async def claim():
    async with local_session() as db:
        await sql(db, "update job set state='failed',error='retry limit' where state='running' and until<=now() and tries>=3")
        j = await one(
            db,
            """with pick as (select id from job where (state='queued' or (state='running' and
    until<=now())) and tries<3 order by id for update skip locked limit 1)
    update job set state='running',tries=tries+1,lease=:lease,until=now()+interval '30 seconds' from pick
    where job.id=pick.id returning job.*""",
            lease=secrets.token_hex(16),
        )
        if not j:
            await db.commit()
            return None
        d = await one(db, "select d.*,p.target from document d join plan p on p.id=d.plan where d.id=:id", id=j.doc)
        await db.commit()
        return j, d


def simulate(target, body):
    # Tiny synthetic candidate producer, never a clinical classifier.
    parts = re.findall(r"[^。，；]+[。，；]?", body)
    matches = [t for t in parts if target in t and "已对照" in t and not re.search(r"未|否认|无法", t)]
    if any(target in t and re.search(r"未|否认|无法", t) for t in parts):
        matches = []
    quote = matches[0] if len(matches) == 1 else next((s for s in parts if target in s), "")
    start = body.find(quote) if quote else -1
    nxt = re.search(r"建议(\d{4})年(\d{1,2})月", body)
    return dict(
        mode="simulation",
        support="support" if len(matches) == 1 else "insufficient",
        quote=quote,
        start=start,
        end=start + len(quote),
        period=f"{nxt[1]}-{int(nxt[2]):02}" if nxt else None,
    )


async def finish(j, d, result):
    async with local_session() as db:
        await sql(db, "select id from plan where id=:p for update", p=d.plan)
        latest = await one(
            db, "select id,revision from document where plan=:p and ref=:r order by revision desc limit 1", p=d.plan, r=d.ref
        )
        stale = latest.id != d.id or latest.revision != d.revision
        state = "failed" if stale or (not result and j.tries >= 3) else ("succeeded" if result else "queued")
        saved = await one(
            db,
            """update job set state=:s,lease=null,until=null,error=:err,result=:r
      where id=:i and doc=:doc and lease=:l and until>clock_timestamp() and state='running' returning id""",
            i=j.id,
            l=j.lease,
            doc=d.id,
            s=state,
            r=json.dumps(result) if result and not stale else None,
            err="superseded" if stale else (None if result else "simulation failed"),
        )
        if not saved:
            return "discarded"
        if state == "succeeded" and result["period"]:
            await sql(
                db,
                """insert into plan(patient,target,period,revision,state,source_ok,version)
         select patient,target,:m,1,'pending',true,0 from plan where id=:p on conflict do nothing""",
                m=result["period"],
                p=d.plan,
            )
        await db.commit()
        return state


async def main():
    got = await claim()
    if not got:
        print("IDLE", flush=True)
        return
    j, d = got
    print("CLAIM", os.getpid(), j.id, j.tries, flush=True)
    await asyncio.sleep(float(os.environ.get("LAB_PAUSE", "0")))
    result = None if os.environ.get("LAB_FAIL") else simulate(d.target, d.body)
    print("RESULT", j.id, await finish(j, d, result), flush=True)


if __name__ == "__main__":
    asyncio.run(main())
