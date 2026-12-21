from collections import Counter, defaultdict
from datetime import date, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import Date, func, select
from sqlalchemy.orm import defer

from backend.contracts import routes
from backend.errors import allow, current
from backend.models.base import now
from backend.models.clinical import Decision, Plan, Round
from backend.models.execution import Task
from backend.models.identity import Account, Audit, Department, Notice, Patient
from backend.models.work import Attempt, Finding, Heartbeat, Job

from .core import rows
from .publications import PLAN_NOTICE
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


def log_view(a: Audit, changes: int):
    op = routes().get(a.action)
    alias = a.role + "-" + a.actor_id[:6]
    return dict(
        **a.view("role category request_id"),
        actorId=alias,
        actor=alias,
        action=op[2]["summary"] if op else a.action,
        resource=(a.resource[:6] + "…") if a.resource else "",
        details="操作被拒绝" if a.category == "ERROR" else f"事务变更 {changes} 项",
    )


def logs(ctx, q, key):
    clauses = (
        []
        if ctx.role == "ADMIN"
        else [Audit.actor_id == ctx.actor, Audit.role == ctx.role]
    )
    if q.get("kind"):
        clauses.append(Audit.category == q["kind"])
    day = func.timezone("Asia/Shanghai", Audit.created_at).cast(Date)
    if q.get("from"):
        clauses.append(day >= date.fromisoformat(q["from"]))
    if q.get("to"):
        clauses.append(day <= date.fromisoformat(q["to"]))
    # Keep reasons and change snapshots in PostgreSQL, including for admins.
    stmt = (
        select(Audit, func.jsonb_array_length(Audit.changes))
        .options(
            defer(Audit.reason, raiseload=True), defer(Audit.changes, raiseload=True)
        )
        .where(*clauses)
        .order_by(Audit.created_at.desc(), Audit.id)
    )
    if q.get("keyword"):
        # Search the translated action and masked actor, never the underlying IDs.
        visible = (log_view(a, n) for a, n in ctx.db.execute(stmt))
        return page(
            q,
            [
                i
                for i in visible
                if match(q, i["action"], i["actor"], i["requestId"], kind=i["category"])
            ],
        )
    number, size = q.get("page", 1), q.get("pageSize", 20)
    offset = (number - 1) * size
    result = ctx.db.execute(
        stmt.add_columns(func.count().over()).limit(size).offset(offset)
    ).all()
    total = result[0][2] if result else 0
    if not result and offset:
        total = ctx.db.scalar(select(func.count()).select_from(Audit).where(*clauses))
    return {
        "page": number,
        "pageSize": size,
        "total": total,
        "items": [log_view(a, n) for a, n, _ in result],
    }


def visible_notices(scope, *terms):
    ctx = scope.ctx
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
    scope = Scope(ctx)
    # Bind by the authorized publication, never by the route or message body.
    # Reminders and replies can share this FK. Only format the release template.
    releases = (
        {p.id: p for p in scope.pubs if p.round_id}
        if ctx.role == "PATIENT" and "followup.read" in ctx.grants
        else {}
    )
    plans = (
        {
            p.id: p
            for p in ctx.db.execute(
                select(Plan.id, Plan.exam, Plan.period).where(
                    Plan.id.in_([r.plan_id for r in releases.values()])
                )
            )
        }
        if releases
        else {}
    )
    data = []
    for n in visible_notices(scope):
        title, content = n.title, n.content or n.title
        release = releases.get(n.publication_id)
        if release and n.title == PLAN_NOTICE and n.content is None:
            plan = plans[release.plan_id]
            period = plan.period
            when = (
                period.get("month")
                or period.get("date")
                or f"{period['start']} 至 {period['end']}"
            )
            if release.id in scope.receipts:
                title = "复查安排已确认收到"
            content = f"{plan.exam} · {when}，查看本版安排"
        if match(
            q,
            title,
            status="READ" if n.read_at else "UNREAD",
            kind="业务通知",
            when=n.created_at,
        ):
            data.append(
                dict(
                    **n.view("user_id role route read_at"),
                    title=title,
                    kind="业务通知",
                    content=content,
                )
            )
    return page(q, data)


def read(ctx, b, key):
    if key:
        n = next(visible_notices(Scope(ctx), Notice.id == key), None)
        allow(n)
        if n.publication_id:
            ctx.proof["publication"] = n.publication_id
        if n.round_id:
            ctx.round(n.round_id)
        current(n, b)
        if n.patient_id:
            ctx.patient(n.patient_id)
        return ctx.change(n, read_at=now()).ref()
    for n in visible_notices(Scope(ctx), Notice.read_at.is_(None)):
        ctx.change(n, read_at=now())
    return {"message": "已全部标为已读"}


def recent_inference(db, config_key):
    zone = ZoneInfo("Asia/Shanghai")
    end = now()
    start = end.replace(second=0, microsecond=0) - timedelta(minutes=14)
    window = (
        Attempt.finished_at.between(start, end),
        Job.config_key == config_key,
    )
    where = (Attempt.stage == "INFER", *window)
    minute = func.date_trunc("minute", Attempt.finished_at)
    counts = dict(
        db.execute(
            select(minute, func.count().filter(Attempt.error.is_(None)))
            .join(Job)
            .where(*where)
            .group_by(minute)
        ).all()
    )
    bins = [start + timedelta(minutes=i) for i in range(15)] if counts else []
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
    incidents = db.execute(
        select(Attempt.stage, Attempt.error)
        .join(Job)
        .where(*window, Attempt.error.is_not(None))
        .order_by(Attempt.finished_at.desc(), Attempt.id)
        .limit(8)
    ).all()
    return (
        throughput,
        latency,
        [
            ("业务核对" if stage == "RECONCILE" else "候选提取") + " · " + error
            for stage, error in incidents
        ],
    )


def inference_activity(db, config_key):
    """Count attempts separately from the jobs, issues and decisions they support."""
    configured = Job.config_key == config_key
    infer = Attempt.stage == "INFER"
    reconcile = Attempt.stage == "RECONCILE"
    trace = Attempt.transport
    counts = (
        db.execute(
            select(
                func.count().filter(infer).label("attempts"),
                func.count(func.distinct(Attempt.job_id))
                .filter(infer)
                .label("attempted"),
                func.count().filter(infer, trace["sent"].as_boolean()).label("sent"),
                func.count()
                .filter(infer, trace["status"].as_integer().is_not(None))
                .label("responses"),
                func.count()
                .filter(infer, trace["model_reply"].as_boolean())
                .label("modelReplies"),
                func.count()
                .filter(
                    infer,
                    Job.metadata_snapshot["provider"].as_string() == "http",
                    trace.is_(None),
                )
                .label("unknown"),
                func.count()
                .filter(
                    infer, Attempt.finished_at.is_not(None), Attempt.error.is_(None)
                )
                .label("succeeded"),
                func.count().filter(infer, Attempt.error.is_not(None)).label("failed"),
                func.count().filter(reconcile).label("reconciliations"),
                func.count()
                .filter(reconcile, Attempt.error.is_not(None))
                .label("reconcileFailed"),
            )
            .select_from(Attempt)
            .join(Job)
            .where(configured)
        )
        .mappings()
        .one()
    )
    totals = dict(counts)
    totals["retries"] = totals["attempts"] - totals.pop("attempted")
    totals["jobs"] = db.scalar(select(func.count()).select_from(Job).where(configured))
    issues = select(Finding.id).join(Job).where(configured)
    totals["issues"] = db.scalar(select(func.count()).select_from(issues.subquery()))
    totals["decisions"] = db.scalar(
        select(func.count())
        .select_from(Decision)
        .where(Decision.snapshot["finding"].as_string().in_(issues))
    )
    return totals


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
    observed = now()
    alive = heartbeat and heartbeat.updated_at > observed - timedelta(seconds=30)
    model_status = heartbeat.model_status if alive and ctx.ai else None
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
    inference_mode = {
        "sglang": "SGLang",
        "fixture": "测试提供方",
        "contract": "HTTP 契约提供方",
    }.get(ctx.config.protocol if ctx.config.provider == "http" else ctx.config.provider)
    service = "DEGRADED"
    if ctx.config.provider == "off":
        state = "未配置 · 可继续人工随访"
        service = "INACTIVE"
    elif not ctx.ai:
        state = f"{inference_mode} · 已由管理员关闭"
        service = "INACTIVE"
    elif not alive:
        state = f"{inference_mode} · 无匹配配置的在线 Worker"
        service = "OFFLINE"
    elif model_status in ("UNAVAILABLE", "MODEL_MISMATCH"):
        state = "SGLang · " + (
            "模型清单不可达" if model_status == "UNAVAILABLE" else "未提供配置的模型"
        )
        service = "OFFLINE"
    elif ctx.config.protocol == "sglang" and model_status is None:
        state = "SGLang · 等待 Worker 核实模型清单"
        service = "NO_RECENT_RESULT"
    elif ctx.config.protocol == "sglang" and model_status != "READY":
        state = "SGLang 协议 · 服务标识未核实"
    elif not last or last.finished_at < observed - timedelta(minutes=5):
        # Neither a fresh heartbeat nor a successful model listing proves a
        # generation succeeded. No synthetic workload is needed to check either.
        service = "NO_RECENT_RESULT"
        detail = "模型清单已核实，" if model_status == "READY" else ""
        state = f"{inference_mode} · {detail}近 5 分钟无已完成的推理记录"
        if last and last.error:
            state += f" · 上次未采用（{last.error}）"
    elif model_status == "READY" and last.error == "TIMEOUT":
        state = "SGLang · 模型清单可达，最近生成请求超时"
    elif last.error == "STALE_INPUT" and (last.transport or {}).get("model_reply"):
        state = f"{inference_mode} · 已收到模型返回，业务依据已变化，旧结果未采用"
    elif last.error:
        state = f"{inference_mode} · 最近推理失败（{last.error}）"
        if last.error in ("TIMEOUT", "UNAVAILABLE"):
            service = "OFFLINE"
    elif ctx.config.protocol == "sglang" and not (last.transport or {}).get(
        "model_reply"
    ):
        state = "SGLang 协议 · 缺少可核实的模型返回记录"
    else:
        state = f"{inference_mode} · 健康 · 最近推理成功"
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
            "status": "ONLINE" if alive else "OFFLINE" if ctx.ai else "INACTIVE",
        },
        {"name": "推理服务", "description": state, "status": service},
    ]
    throughput, latency, incidents = recent_inference(db, ctx.config.fingerprint())
    configuration = {
        "provider": ctx.config.provider,
        "protocol": ctx.config.protocol if ctx.config.provider == "http" else None,
        "modelStatus": model_status,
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
        "activity": inference_activity(db, ctx.config.fingerprint()),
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
