import hashlib
import hmac

from fastapi import HTTPException
from sqlalchemy import text

from ...infrastructure.config.settings import settings
from .permissions import Rad


async def sql(db, q, **args):
    return await db.execute(text(q), args)


async def one(db, q, **args):
    return (await sql(db, q, **args)).mappings().first()


def require(condition, status=403):
    if not condition:
        raise HTTPException(
            status,
            {403: "无权访问", 409: "状态已变化，请刷新核对", 422: "检查输入", 429: "请稍后重试"}.get(status, "请求未完成"),
        )


def digest(value):
    return hmac.new(settings.SECRET_KEY.encode(), value.encode(), hashlib.sha256).hexdigest()


async def audit(db, u, action, subject, detail=""):
    await sql(db, "insert into audit(uid,action,subject,detail) values(:u,:a,:s,:d)", u=u, a=action, s=str(subject), d=detail)


def role(perms):
    roles = [str(x).split(".")[1] for x in Rad if x in perms]
    require(len(roles) == 1)
    return roles[0]


async def staff_scope(db, uid, perms, pid, lock=False):
    r = role(perms)
    require(r in ("doctor", "manager", "nurse"))
    row = await one(
        db,
        """select p.*,x.doctor,x.code,x.dept from plan p join patient x on x.id=p.patient
 join staff s on s.dept=x.dept and s.uid=:u where p.id=:pid"""
        + (" for update of p" if lock else ""),
        u=uid,
        pid=pid,
    )
    require(row and (r != "doctor" or row.doctor == uid))
    return row
