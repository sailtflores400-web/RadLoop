import os
import secrets
from datetime import timedelta

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from sqlalchemy import update

from backend.errors import Rejected, allow, current, require, valid
from backend.models.base import now
from backend.models.identity import (
    Account,
    Binding,
    Challenge,
    Department,
    LoginSession,
    Patient,
)

from .core import digest, get, insert, lock, modify, one

passwords = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=2)


def isolated():
    return os.environ.get("RADLOOP_ISOLATED") == "1"


def user_view(db, u, departments=None):
    dept = (
        (
            departments[u.department_id]
            if departments is not None
            else get(db, Department, u.department_id)
        )
        if u.department_id
        else None
    )
    return dict(
        **u.view(
            "account name phone enabled force_change roles department_id grants denials managed_departments"
        ),
        employeeId=u.id if dept else None,
        departmentName=dept.name if dept else None,
    )


def me(ctx, b, key):
    from backend.models.identity import Policy

    data = user_view(ctx.db, ctx.user)
    data["managedDepartments"] = [ctx.dept] if ctx.manager else []
    return dict(
        **data,
        role=ctx.role,
        permissions=sorted(ctx.grants),
        scope=get(ctx.db, Policy, ctx.role).scope,
        dutyDepartments=[ctx.dept] if ctx.duty else [],
        patientId=ctx.bound,
        expiresAt=ctx.session.expires_at.isoformat(),
    )


def invalidate(db, user_id, keep=None):
    invalidate_many(db, [user_id], keep)


def invalidate_many(db, user_ids, keep=None):
    db.execute(
        update(LoginSession)
        .where(
            LoginSession.user_id.in_(user_ids),
            LoginSession.revoked_at.is_(None),
            LoginSession.id != keep,
        )
        .values(revoked_at=now())
    )


def issue(ctx, user, role):
    allow(user.enabled and role in user.roles, "账号已停用或无此身份")
    session_token = secrets.token_urlsafe(40)
    expires = now() + timedelta(minutes=ctx.settings["sessionMinutes"])
    insert(
        ctx.db,
        LoginSession,
        id=digest(session_token),
        user_id=user.id,
        role=role,
        expires_at=expires,
    )
    ctx.user = user
    ctx.role = role
    return {"token": session_token, "expiresAt": expires.isoformat()}


def challenge(db, purpose, account):
    k = digest(purpose + "|" + account)
    lock(db, "challenge/" + k)
    row = db.get(Challenge, k)
    if not row:
        row = insert(db, Challenge, id=k, expires_at=now())
    if row.expires_at <= now():
        modify(row, digest=None, attempts=0, expires_at=now() + timedelta(minutes=5))
    require(row.attempts < 5, "尝试次数过多，请稍后再试", "RATE_LIMIT", 429)
    return row


def fail(ctx, c):
    # Request dispatch commits only this failed-attempt transaction. No domain writes precede it.
    c.attempts += 1
    ctx.db.flush()
    raise Rejected(422, "INVALID_CHALLENGE", "账号凭证错误或验证码已失效")


def send_code(ctx, b, key):
    allow(isolated(), "未接入已核验短信渠道")
    row = challenge(ctx.db, "sms", b["phone"])
    require(
        not row.digest or row.updated_at < now() - timedelta(seconds=60),
        "请稍后再获取验证码",
        "RATE_LIMIT",
        429,
    )
    code = f"{secrets.randbelow(1000000):06d}"
    modify(row, digest=passwords.hash(code), expires_at=now() + timedelta(minutes=5))
    return {"expiresIn": 300, "retryAfter": 60, "demoCode": code}


def verifies(hashed, secret):
    try:
        return bool(hashed and passwords.verify(hashed, secret))
    except (ValueError, VerificationError):
        return False


def sms(ctx, b):
    c = challenge(ctx.db, "sms", b["phone"])
    if not verifies(c.digest, b["code"]):
        fail(ctx, c)
    c.digest = None


def login(ctx, b, key):
    if b["method"] == "SMS":
        sms(ctx, b)
        u = one(ctx.db, Account, Account.phone == b["phone"])
        require(
            u and u.roles == ["PATIENT"],
            "患者账号不存在，请先注册",
            "PATIENT_REQUIRED",
            422,
        )
        return issue(ctx, u, "PATIENT")
    account = b["account"].strip().casefold()
    c = challenge(ctx.db, "login", account)
    u = one(ctx.db, Account, Account.account == account)
    if not u or not u.department_id or not verifies(u.password_hash, b["password"]):
        fail(ctx, c)
    c.attempts = 0
    return issue(ctx, u, b.get("role", u.roles[0]))


def register(ctx, b, key):
    sms(ctx, b)
    require(
        not one(ctx.db, Account, Account.phone == b["phone"]),
        "该号码已注册，请直接登录",
    )
    u = ctx.add(
        Account, name=b["name"], account=b["phone"], phone=b["phone"], roles=["PATIENT"]
    )
    return issue(ctx, u, "PATIENT")


def logout(ctx, b, key):
    ctx.session.revoked_at = now()
    return {"message": "已退出"}


def switch(ctx, b, key):
    ctx.session.revoked_at = now()
    return issue(ctx, ctx.user, b["role"])


def change_password(ctx, b, key):
    current(ctx.user, b)
    allow(ctx.user.department_id)
    c = challenge(ctx.db, "password", ctx.actor)
    if not verifies(ctx.user.password_hash, b["currentPassword"]):
        fail(ctx, c)
    valid(b["currentPassword"] != b["newPassword"], "请设置不同的新密码")
    ctx.change(
        ctx.user, password_hash=passwords.hash(b["newPassword"]), force_change=False
    )
    invalidate(ctx.db, ctx.actor, ctx.session.id)
    return {"message": "密码已更新"}


def profile(ctx, b, key):
    current(ctx.user, b)
    if ctx.role == "PATIENT":
        allow(b.get("code"), "更换患者手机号需先验证新号码")
        sms(ctx, b)
        require(not ctx.bound, "请先解除原档案绑定，再核验新联系方式")
        ctx.user.account = b["phone"]
    return ctx.change(ctx.user, phone=b["phone"]).ref()


def active_binding(db, pid):
    return one(db, Binding, Binding.patient_id == pid, Binding.revoked_at.is_(None))


def ticket(ctx, b, key):
    allow(isolated(), "未配置正式档案核验机构")
    p = ctx.patient(key)
    current(p, b)
    old = active_binding(ctx.db, key)
    require(not old or not old.consumed_at, "档案已绑定，请先解除关联")
    if old:
        ctx.change(old, revoked_at=now(), digest=None)
    code = secrets.token_urlsafe(12)
    expiry = now() + timedelta(seconds=600)
    ctx.add(
        Binding,
        patient_id=key,
        phone=p.phone,
        digest=passwords.hash(code),
        issued_by=ctx.actor,
        expires_at=expiry,
    )
    return dict(**ctx.change(p).ref(), code=code, expiresAt=expiry.isoformat())


def bind(ctx, b, key):
    allow(isolated() and not ctx.bound, "请先核对绑定状态")
    c = challenge(ctx.db, "binding", ctx.actor)
    p = one(ctx.db, Patient, Patient.number == b["number"])
    t = active_binding(ctx.db, p.id) if p else None
    if not (
        t
        and not t.consumed_at
        and t.phone == ctx.user.phone == p.phone
        and p.name == b["name"]
        and t.expires_at > now()
        and verifies(t.digest, b["code"])
    ):
        fail(ctx, c)
    ctx.change(t, user_id=ctx.actor, consumed_at=now(), digest=None)
    ctx.change(p)
    ctx.change(ctx.user)
    ctx.proof.update(bound=p.id, binding=t.id)
    return t.view("user_id patient_id")


def revoke(ctx, b, key):
    if ctx.role == "PATIENT":
        allow(ctx.bound)
        p = ctx.patient(ctx.bound)
        current(ctx.user, b)
    else:
        p = ctx.patient(key)
        current(p, b)
    t = active_binding(ctx.db, p.id)
    require(t, "没有待撤销的关联或凭据")
    ctx.change(t, revoked_at=now(), digest=None)
    if t.user_id:
        invalidate(ctx.db, t.user_id)
        ctx.change(get(ctx.db, Account, t.user_id))
    return ctx.change(p).ref()


handlers = {
    "me": me,
    "sendCode": send_code,
    "login": login,
    "registerPatient": register,
    "logout": logout,
    "switchRole": switch,
    "changePassword": change_password,
    "updateProfile": profile,
    "issueBinding": ticket,
    "bind": bind,
    "unbind": revoke,
    "revokeBinding": revoke,
}
