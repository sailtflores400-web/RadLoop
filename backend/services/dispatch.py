"""One business transaction. Reauthorize before command replay or any mutation."""

import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.contracts import routes, validate
from backend.db import engine
from backend.errors import Rejected, allow, require, valid
from backend.models.clinical import (
    Case,
    File,
    Publication,
    Recommendation,
    Report,
    Round,
    Target,
)
from backend.models.execution import Activity, Appointment, Handover, Reschedule, Task
from backend.models.identity import Command
from backend.models.work import Finding, Job

from . import (
    admin,
    archive,
    audit,
    auth,
    cases,
    comparison,
    coordination,
    corrections,
    dashboard,
    documents,
    external_receipt,
    files,
    imports,
    jobs,
    materials,
    operations,
    plans,
    proposals,
    publications,
    responsibility,
    reviews,
    tasks,
    views,
)
from .core import ACTIVE, Context, digest, get, insert, lock

modules = [
    admin,
    auth,
    responsibility,
    archive,
    cases,
    external_receipt,
    files,
    jobs,
    documents,
    tasks,
    plans,
    proposals,
    publications,
    coordination,
    views,
    materials,
    reviews,
    dashboard,
    operations,
    audit,
    imports,
    corrections,
    comparison,
]
HANDLERS = {op: handler for m in modules for op, handler in m.handlers.items()}
EXCLUSIVE = set(admin.handlers) | {
    "bind",
    "unbind",
    "issueBinding",
    "revokeBinding",
    "registerPatient",
    "changePassword",
    "updateProfile",
    "logout",
    "switchRole",
    "acceptHandover",
    "complete",
    "withdraw",
    "withdrawPlan",
    "cancelRound",
    "amendPlan",
    "approve",
    "correct",
    "correctReport",
    "takeCase",
    "transferDoctor",
    "import",
    "retryImport",
}
# Public challenges and session rotation do not have a reusable authenticated
# scope. Never store a bearer token, a one-time ticket or a reset secret.
NO_RECEIPT = {
    "login",
    "sendCode",
    "registerPatient",
    "logout",
    "switchRole",
}
SENSITIVE_INPUT = {
    "bind",
    "changePassword",
    "createUser",
    "resetPassword",
    "updateProfile",
}
OWNERS = {
    "case-sheets": Case,
    "rounds": Round,
    "reports": Report,
    "documents": Report,
    "appointments": Appointment,
    "followup-tasks": Task,
    "followup-targets": Target,
    "audit-findings": Finding,
    "audit-jobs": Job,
}


def patient_key(db, op, key, b):
    if op == "createPatient":
        return None
    if op in ("transferDoctor", "issueBinding", "revokeBinding", "takeCase"):
        return key
    if op in (
        "acceptHandover",
        "rejectHandover",
        "cancelHandover",
        "approve",
        "reject",
        "coordinate",
        "cancelChange",
        "reply",
        "escalate",
    ):
        model = (
            Handover
            if "Handover" in op
            else Activity
            if op in ("reply", "escalate")
            else Reschedule
        )
        return db.scalar(
            select(Task.patient_id)
            .join(model, model.task_id == Task.id)
            .where(model.id == key)
        )
    if op == "next":
        return db.scalar(
            select(Round.patient_id)
            .join(Recommendation, Recommendation.round_id == Round.id)
            .where(Recommendation.id == key)
        )
    model = OWNERS.get(routes()[op][1].split("/")[1])
    if key and model:
        return db.scalar(select(model.patient_id).where(model.id == key))
    for field, kind in [
        ("taskId", Task),
        ("roundId", Round),
        ("appointmentId", Appointment),
    ]:
        if b.get(field):
            return db.scalar(select(kind.patient_id).where(kind.id == b[field]))
    return (
        b.get("patientId")
        or b.get("plan", {}).get("patientId")
        or b.get("draft", {}).get("patientId")
    )


def replay(ctx, proof):
    if proof.get("manager"):
        allow(
            ctx.manager
            and ctx.dept == proof["manager"]
            and "patient.transfer" in ctx.grants
        )
    if proof.get("duty"):
        allow(ctx.duty and ctx.dept == proof["duty"])
    for pid in proof.get("patients", []):
        ctx.patient(pid)
    if proof.get("patient"):
        ctx.patient(proof["patient"])
    if proof.get("round"):
        ctx.round(proof["round"])
    if proof.get("task"):
        ctx.task(proof["task"])
    if proof.get("publication"):
        allow(get(ctx.db, Publication, proof["publication"]).status == "PUBLISHED")
    if proof.get("assignment"):
        t = get(ctx.db, Task, proof["assignment"])
        allow(
            t.department_id == ctx.dept
            and (
                (t.owner_id == ctx.actor and t.status in ACTIVE)
                or (
                    not t.owner_id
                    and t.status == "PENDING_ACCEPTANCE"
                    and t.assigned_id == ctx.actor
                )
            )
        )
    if proof.get("handover"):
        h = get(ctx.db, Handover, proof["handover"])
        allow(
            ctx.actor in (h.from_id, h.to_id)
            and ctx.dept == get(ctx.db, Task, h.task_id).department_id
        )
    if proof.get("temporary"):
        f = get(ctx.db, File, proof["temporary"])
        allow(f.owner_id == ctx.actor and not (f.case_id or f.report_id))
        allow(not files.referenced(ctx.db, [f.id]))
    if proof.get("bound"):
        allow(ctx.bound == proof["bound"])
    if proof.get("binding"):
        current_binding = auth.active_binding(ctx.db, ctx.bound)
        allow(current_binding and current_binding.id == proof["binding"])


def invoke(ctx, key, b, token, idempotency):
    db = ctx.db
    op = ctx.operation
    method, _, spec = routes()[op]
    write = method != "GET"
    lock(db, "authorization", shared=not (write and op in EXCLUSIVE))
    ctx.authorize(token)
    valid(not key or re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", key), "无效资源编号")
    validate(op, b)
    handler = HANDLERS.get(op)
    require(handler, "该业务入口尚未启用", "NOT_ENABLED", 503)
    if write:
        valid(re.fullmatch(r"[\x21-\x7e]{8,128}", idempotency), "缺少有效幂等键")
        pid = patient_key(db, op, key, b)
        if pid:
            lock(db, "patient/" + pid)
    cache = write and op not in NO_RECEIPT and ctx.user
    if cache:
        scope = digest([ctx.actor, ctx.role, op, key, idempotency])
        lock(db, "cmd/" + scope)
        fingerprint = digest(
            [
                b,
                digest(ctx.file[1].hex()) if ctx.file else None,
                ctx.file[0] if ctx.file else None,
            ]
        )
        old = db.get(Command, scope)
        if old:
            replay(ctx, old.authorization)
            require(
                auth.verifies(old.fingerprint, fingerprint)
                if op in SENSITIVE_INPUT
                else fingerprint == old.fingerprint,
                "同一幂等键不能提交不同内容",
                "IDEMPOTENCY_CONFLICT",
            )
            require(
                op != "issueBinding",
                "绑定码只在签发时显示一次。若未收到，请刷新档案后重领",
                "ONE_TIME_RESPONSE",
            )
            return old.response
        if ctx.bound:
            ctx.proof["bound"] = ctx.bound
    result = handler(ctx, b, key)
    validate(op, result, output=True)
    if write and ctx.user:
        category = "CLINICAL"
        if op in admin.handlers:
            category = "PERMISSION" if op not in ("updateSettings",) else "SYSTEM"
        elif op in auth.handlers:
            category = "ACCOUNT"
        elif op in ("createJob", "retryJob", "rerun"):
            category = "AI"
        rid = key or result.get("id") or result.get("jobId") or ctx.actor
        ctx.log(rid, category, b.get("reason") or b.get("comment") or spec["summary"])
        if cache:
            insert(
                db,
                Command,
                id=scope,
                user_id=ctx.actor,
                # A fast hash of an otherwise predictable request body could
                # turn a receipt into a second, weaker password verifier.
                fingerprint=auth.passwords.hash(fingerprint)
                if op in SENSITIVE_INPUT
                else fingerprint,
                response={} if op == "issueBinding" else result,
                authorization=ctx.proof,
            )
    return result


def dispatch(config, operation, key, data, token, idempotency, request_id, file):
    with Session(engine(), expire_on_commit=False) as db:
        ctx = Context(db, config, operation, request_id, file=file)
        try:
            result = invoke(ctx, key, data, token, idempotency)
            db.commit()
            return result
        except Rejected as e:
            if e.code == "INVALID_CHALLENGE":
                db.commit()
            else:
                db.rollback()
            if ctx.user and e.status in (403, 409):
                ctx.changes = []
                ctx.log("", "ERROR", e.code)
                db.commit()
            raise
