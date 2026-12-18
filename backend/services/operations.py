from collections import Counter, defaultdict
from datetime import timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import func, select

from backend.contracts import routes
from backend.errors import allow, current
from backend.models.base import now
from backend.models.clinical import Plan, Round
from backend.models.execution import Task
from backend.models.identity import Account, Audit, Department, Notice, Patient
from backend.models.work import Attempt, Heartbeat, Job

from .core import rows
from .query import match, overdue, page
from .scope import Scope


def metric(label, value, route="", unit=""):
    return {"label": label, "value": value, "route": route, "unit": unit}


def series(counts):
    return [{"label": k, "value": v} for k, v in counts.items()]


def stats(db):
    deps = rows(db, Department)
    staff = dict(
        db.execute(
            select(Account.department_id, func.count())
            .where(Account.enabled.is_(True))
            .group_by(Account.department_id)
        ).all()
    )
    patients = dict(
        db.execute(
            select(Patient.department_id, func.count()).group_by(Patient.department_id)
        ).all()
    )
    counts = defaultdict(Counter)
    for dep, status, r, plan in db.execute(
        select(Task.department_id, Task.status, Round, Plan)
        .join(Round, Round.id == Task.round_id)
        .join(Plan, Plan.id == Task.plan_id)
    ):
        counts[dep][status] += 1
        counts[dep]["overdue"] += int(overdue(r, plan))
    data = []
    for dep in deps:
        c = counts[dep.id]
        data.append(
            {
                "id": dep.id,
                "name": dep.name,
                "staff": staff.get(dep.id, 0),
                "patients": patients.get(dep.id, 0),
                "tasks": sum(v for k, v in c.items() if k != "overdue"),
                "unassigned": c["PENDING_ASSIGNMENT"],
                "pending": c["PENDING_ACCEPTANCE"],
                "overdue": c["overdue"],
                "review": c["PENDING_REVIEW"],
                "completed": c["COMPLETED"],
            }
        )
    return data


def logs(ctx, q, key):
    admin = ctx.role == "ADMIN"
    clauses = [] if admin else [Audit.actor_id == ctx.actor, Audit.role == ctx.role]
    entries = rows(ctx.db, Audit, *clauses)
    data = []
    for a in entries:
        op = routes().get(a.action)
        action = op[2]["summary"] if op else a.action
        alias = a.role + "-" + a.actor_id[:6]
        if not match(
            q, action, alias, a.request_id, when=a.created_at, kind=a.category
        ):
            continue
        # No request bodies, raw reasons, patient numbers, full resource IDs or original text.
        category = a.category
        detail = (
            "操作被拒绝"
            if category == "ERROR"
            else "事务变更 " + str(len(a.changes)) + " 项"
        )
        resource = (a.resource[:6] + "…") if a.resource else ""
        data.append(
            dict(
                **a.view("role category request_id"),
                actorId=alias,
                actor=alias,
                action=action,
                resource=resource,
                details=detail,
            )
        )
    return page(q, data)


def visible_notices(ctx, *terms):
    scope = Scope(ctx)
    publications = (
        {
            p.id
            for p in scope.pubs
            if (p.round_id and "followup.read" in ctx.grants)
            or (p.case_id and "caseSheet.read" in ctx.grants)
        }
        if ctx.role == "PATIENT"
        else set()
    )
    for n in rows(
        ctx.db, Notice, Notice.user_id == ctx.actor, Notice.role == ctx.role, *terms
    ):
        if n.patient_id and n.patient_id not in scope.patients:
            continue
        if n.round_id and n.round_id not in scope.rounds:
            continue
        # Legacy notices do not prove which publication they referred to.
        if n.publication_id and n.publication_id not in publications:
            continue
        if (
            ctx.role == "PATIENT"
            and n.route.startswith(("/patient/followups/", "/patient/cases/"))
            and not n.publication_id
        ):
            continue
        yield n


def notices(ctx, q, key):
    data = []
    for n in visible_notices(ctx):
        if match(
            q,
            n.title,
            status="READ" if n.read_at else "UNREAD",
            kind="业务通知",
            when=n.created_at,
        ):
            data.append(
                dict(
                    **n.view("user_id role title route read_at"),
                    kind="业务通知",
                    content=n.content or n.title,
                )
            )
    return page(q, data)


def read(ctx, b, key):
    if key:
        n = next(visible_notices(ctx, Notice.id == key), None)
        allow(n)
        if n.publication_id:
            ctx.proof["publication"] = n.publication_id
        if n.round_id:
            ctx.round(n.round_id)
        current(n, b)
        if n.patient_id:
            ctx.patient(n.patient_id)
        return ctx.change(n, read_at=now()).ref()
    for n in visible_notices(ctx, Notice.read_at.is_(None)):
        ctx.change(n, read_at=now())
    return {"message": "已全部标为已读"}


def recent_inference(db, config_key):
    zone = ZoneInfo("Asia/Shanghai")
    end = now()
    start = end.replace(second=0, microsecond=0) - timedelta(minutes=14)
    where = (
        Attempt.stage == "INFER",
        Attempt.finished_at.between(start, end),
        Job.config_key == config_key,
    )
    minute = func.date_trunc("minute", Attempt.finished_at)
    counts = dict(
        db.execute(
            select(minute, func.count().filter(Attempt.error.is_(None)))
            .join(Job)
            .where(*where)
            .group_by(minute)
        ).all()
    )
    if not counts:
        return [], [], []
    bins = [start + timedelta(minutes=i) for i in range(15)]
    throughput = series(
        {at.astimezone(zone).strftime("%H:%M"): counts.get(at, 0) for at in bins}
    )
    recent = (
        select(Attempt.finished_at, Attempt.elapsed_ms)
        .join(Job)
        .where(*where, Attempt.elapsed_ms.is_not(None))
        .order_by(Attempt.finished_at.desc(), Attempt.id)
        .limit(12)
    )
    latency = [
        {"label": at.astimezone(zone).strftime("%H:%M:%S"), "value": ms}
        for at, ms in reversed(db.execute(recent).all())
    ]
    incidents = db.scalars(
        select(Attempt.error)
        .join(Job)
        .where(*where, Attempt.error.is_not(None))
        .order_by(Attempt.finished_at.desc(), Attempt.id)
        .limit(8)
    ).all()
    return throughput, latency, incidents


def monitor(ctx, q, key):
    db = ctx.db
    totals = Counter(
        dict(db.execute(select(Job.status, func.count()).group_by(Job.status)).all())
    )
    mismatched = db.scalar(
        select(func.count())
        .select_from(Job)
        .where(
            Job.stage == "INFER",
            Job.config_key != ctx.config.fingerprint(),
            Job.status.in_(["RUNNING", "QUEUED"]),
        )
    )
    heartbeat = db.scalar(
        select(Heartbeat)
        .where(Heartbeat.config_key == ctx.config.fingerprint())
        .order_by(Heartbeat.updated_at.desc())
        .limit(1)
    )
    alive = heartbeat and heartbeat.updated_at > now() - timedelta(seconds=30)
    last = db.scalar(
        select(Attempt)
        .join(Job)
        .where(
            Attempt.stage == "INFER",
            Attempt.finished_at.is_not(None),
            Job.config_key == ctx.config.fingerprint(),
        )
        .order_by(Attempt.finished_at.desc())
        .limit(1)
    )
    service = "DEGRADED"
    if ctx.config.provider == "off":
        state = "未配置 · 可继续人工随访"
    elif not ctx.ai:
        state = "已由管理员关闭"
    elif not alive:
        state = "不可用 · 无匹配配置的在线 Worker"
        service = "OFFLINE"
    elif not last or last.finished_at < now() - timedelta(minutes=5):
        state = "已配置 · 暂无近期成功探测"
    elif last.error:
        state = "不可用 · " + last.error
        service = "OFFLINE"
    else:
        state = "健康 · 最近推理成功（测试提供方）"
        service = "ONLINE"
    services = [
        {"name": "API", "description": "当前请求已通过服务端认证", "status": "ONLINE"},
        {"name": "PostgreSQL", "description": "业务库查询成功", "status": "ONLINE"},
        {
            "name": "Worker",
            "description": (
                "最近心跳 " + heartbeat.updated_at.isoformat()
                if heartbeat
                else "未收到心跳"
            ),
            "status": "ONLINE" if alive else "OFFLINE",
        },
        {"name": "推理服务", "description": state, "status": service},
    ]
    throughput, latency, incidents = recent_inference(db, ctx.config.fingerprint())
    configuration = {
        "provider": ctx.config.provider,
        "enabled": ctx.ai,
        "workerOnline": bool(alive),
        "timeout": ctx.config.timeout,
        "retries": ctx.config.retries,
        "concurrency": ctx.config.concurrency,
        "maxInput": ctx.config.max_input,
        "maxOutput": ctx.config.max_output,
        "prompt": ctx.config.prompt or None,
    }
    return {
        "configuration": configuration,
        "services": services,
        "resources": [],
        "throughput": throughput,
        "latency": latency,
        "compare": [],
        "model": ctx.config.model or ctx.config.provider,
        "device": "未采集",
        "gpu": [],
        "incidents": incidents,
        "metrics": [
            metric("排队中", totals["QUEUED"]),
            metric("运行中", totals["RUNNING"]),
            metric("已完成", totals["SUCCEEDED"]),
            metric("失败", totals["FAILED"]),
            metric("旧配置待处理", mismatched),
        ],
        "queue": series(
            {
                k: totals[k]
                for k in (
                    "QUEUED",
                    "RUNNING",
                    "SUCCEEDED",
                    "PARTIAL_FAILED",
                    "FAILED",
                    "CANCELLED",
                )
            }
        ),
    }


handlers = {
    "monitor": monitor,
    "notices": notices,
    "logs": logs,
    "read": read,
    "readAll": read,
}
