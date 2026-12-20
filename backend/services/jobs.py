"""Transactional inference queue and authorized technical projections."""

from datetime import date

from sqlalchemy import Date, case, cast, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import aliased, defer

from backend.errors import allow, current, require, valid
from backend.models.base import now
from backend.models.clinical import Decision, Plan, Report, ReportVersion, Round
from backend.models.execution import Task
from backend.models.identity import Patient
from backend.models.work import Attempt, Job, Result
from inference.contract import FORMATS

from .core import LIVE, digest, get, modify
from .facts import extract_fact
from .inference_input import fresh, latest, model_input
from .query import match
from .scope import Scope, patient_filter


def finish_attempt(db, j, error=None):
    at = now()
    attempt = get(db, Attempt, j.lease_token)
    modify(
        attempt,
        finished_at=at,
        elapsed_ms=max(0, int((at - attempt.created_at).total_seconds() * 1000)),
        error=error,
    )
    return at


def request_values(
    ctx, d, v, round_row=None, *, scope="PATIENT", window=None, cache=None
):
    payload, mapping, target, unsafe = model_input(ctx.db, d, v, round_row, cache=cache)
    config = ctx.config
    payload["schemaVersion"] = config.version_for(payload["kind"])
    rid = round_row.id if round_row else d.round_id
    fingerprint = digest([payload, mapping, target, rid, config.fingerprint(), None])
    return {
        "patient_id": d.patient_id,
        "doctor_id": get(ctx.db, Patient, d.patient_id).doctor_id,
        "target_id": target,
        "round_id": rid,
        "scope": scope,
        "source": d.source,
        "request_key": fingerprint,
        "config_key": config.fingerprint(),
        "payload": {} if unsafe else payload,
        "mapping": mapping,
        "finished_at": now() if unsafe else None,
        "status": "FAILED" if unsafe else "QUEUED",
        "last_error": "IDENTIFIER_IN_TEXT" if unsafe else None,
        "metadata_snapshot": dict(
            provider=config.provider,
            model=config.model or None,
            prompt=config.prompt or None,
            contract=payload["schemaVersion"],
            **({"protocol": config.protocol} if config.provider == "http" else {}),
            **(window or {}),
        ),
    }


def reserve(ctx, items):
    """Let the unique key arbitrate concurrent individual and batched submissions."""
    requests = {item["request_key"]: item for item in items}
    reserved = {}
    stmt = (
        pg_insert(Job)
        .on_conflict_do_nothing(index_elements=[Job.request_key])
        .returning(Job)
    )
    ordered = sorted(requests)
    for i in range(0, len(ordered), 200):
        keys = ordered[i : i + 200]
        for j in ctx.db.scalars(stmt.values([requests[k] for k in keys])):
            reserved[j.request_key] = ctx.record_insert(j, requests[j.request_key])
        existing = set(keys) - reserved.keys()
        if not existing:
            continue
        old = ctx.db.scalars(
            select(Job)
            .options(defer(Job.payload))
            .where(Job.request_key.in_(existing))
            .order_by(Job.request_key)
            .with_for_update()
        ).all()
        resumable = []
        for j in old:
            reserved[j.request_key] = j
            if (
                j.status == "CANCELLED"
                and j.last_error in ("DISABLED", "STALE_INPUT")
                and requests[j.request_key]["status"] == "QUEUED"
            ):
                resumable.append(j)
        if resumable:
            saved = set(
                ctx.db.scalars(
                    select(Result.job_id).where(
                        Result.job_id.in_([j.id for j in resumable])
                    )
                )
            )
            for j in resumable:
                ctx.change(
                    j,
                    status="QUEUED",
                    stage="RECONCILE" if j.id in saved else "INFER",
                    available_at=now(),
                    failures=0,
                    last_error=None,
                    finished_at=None,
                )
    return [reserved[k] for k in requests]


def enqueue(ctx, d, v, *, round_row=None):
    if not ctx.ai:
        return None
    options = request_values(ctx, d, v, round_row)
    return reserve(ctx, [options])[0]


def recheck(ctx, pid):
    # Only reconciliation consumes these rows. No calls to enqueue or the provider.
    if not ctx.ai:
        return
    # One lease recalculates the whole authorized patient chart. Concurrent changes
    # are serialized by patient lock until that short reconciliation commits.
    saved = ctx.db.scalars(
        select(Job)
        .join(Result)
        .where(
            Job.patient_id == pid,
            Job.metadata_snapshot["contract"].as_string().in_(tuple(FORMATS)),
            Job.status.in_(["QUEUED", "RUNNING", "SUCCEEDED"]),
        )
        .order_by(Job.created_at.desc(), Job.id)
    )
    for j in saved:
        if not fresh(ctx.db, j):
            continue
        if j.status == "SUCCEEDED":
            ctx.change(
                j,
                stage="RECONCILE",
                status="QUEUED",
                last_error=None,
                failures=0,
                available_at=now(),
                finished_at=None,
            )
        return


def scan(ctx, b, key):
    require(ctx.ai, "推理未配置或已关闭，可继续人工随访")
    scope = b["scope"]
    valid(scope != "PATIENT" or b.get("patientId"))
    if b.get("patientId"):
        ctx.patient(b["patientId"])
    s = Scope(ctx, b.get("patientId"))
    items = []
    window = {k: b[k] for k in ("from", "to") if k in b}
    for d in s.documents.values():
        exam = s.exams[d.examination_id]
        if d.status == "STALE" or not match(b, when=exam.exam_date):
            continue
        if scope == "ORIGINAL" and d.kind not in ("ORIGINAL", "CONSULT"):
            continue
        if scope == "RECHECK" and d.kind not in ("RECHECK", "SUPPLEMENT"):
            continue
        v = s.versions[d.id][0]
        rounds = [d.round_id]
        if d.kind in ("RECHECK", "SUPPLEMENT"):
            rounds.extend(link.round_id for link in s.links[v.id])
        for rid in rounds:
            linked = s.rounds.get(rid) if rid else None
            items.append(
                request_values(ctx, d, v, linked, scope=scope, window=window, cache=s)
            )
    require(items, "范围内没有可以核查的文档")
    selected = reserve(ctx, items)
    ctx.proof["patients"] = sorted({j.patient_id for j in selected})
    return {"jobId": selected[0].id, "jobIds": [j.id for j in selected]}


def changed_provider(j, config_key):
    return j.stage == "INFER" and j.config_key != config_key


def transferable(j, config_key):
    return changed_provider(j, config_key) and (
        j.status == "QUEUED" or (j.status == "RUNNING" and j.lease_until <= now())
    )


def job_view(j, totals, config_key, summary=False, admin=False):
    view = j.view("scope doctor_id status finished_at retry_of")
    attempts, wait, elapsed = totals.get(j.id, (0, 0, 0))
    meta = j.metadata_snapshot
    view["diagnostics"] = {
        "stage": j.stage,
        "configurationChanged": changed_provider(j, config_key),
        "canTransfer": not admin and transferable(j, config_key),
        "source": j.source,
        "attempts": attempts,
        "waitMs": wait,
        "elapsedMs": elapsed,
        "provider": meta["provider"],
        "contract": meta["contract"],
        "model": meta.get("model"),
        "prompt": meta.get("prompt"),
    }
    if admin or not j.doctor_id:
        view["doctorId"] = "restricted"
    view.update(
        {"from": j.metadata_snapshot.get("from"), "to": j.metadata_snapshot.get("to")}
    )
    view.update(
        processed=len(j.mapping) if j.status == "SUCCEEDED" else 0,
        errors=[j.stage + " · " + j.last_error] if j.last_error else [],
    )
    if summary:
        return dict(**view, documentCount=len(j.mapping))
    return {**view, "patientId": j.patient_id, "versionIds": j.version_ids}


def job_totals(db, items):
    stmt = (
        select(
            Attempt.job_id,
            func.count(),
            func.sum(Attempt.wait_ms),
            func.coalesce(func.sum(Attempt.elapsed_ms), 0),
        )
        .where(Attempt.job_id.in_([j.id for j in items]))
        .group_by(Attempt.job_id)
    )
    return {k: (n, w, e) for k, n, w, e in db.execute(stmt)}


def show_extraction(ctx, views):
    # Only after patient scoping. A successful extraction can be empty.
    # Read the status in one batch, without loading clinical text or candidates.
    if ctx.role != "DOCTOR" or "report.read" not in ctx.grants:
        return
    done = {v["id"]: v for v in views if v["status"] == "SUCCEEDED"}
    if done:
        statuses = select(Result.job_id, Result.validated["status"].as_string()).where(
            Result.job_id.in_(done)
        )
        for job_id, status in ctx.db.execute(statuses):
            if status:
                done[job_id]["diagnostics"]["extraction"] = status


def latest_report_version(version):
    """A missing parent satisfies this check for standalone originals."""
    newer = aliased(ReportVersion)
    return (
        ~select(newer.id)
        .where(newer.report_id == version.report_id, newer.version > version.version)
        .exists()
    )


def report_state(status, parent_current, job, enabled):
    if status == "STALE" or not parent_current:
        return "STALE"
    if not enabled:
        return "DISABLED"
    if not job:
        return "MANUAL"
    if job.status == "CANCELLED":
        return "STALE" if job.last_error == "STALE_INPUT" else "MANUAL"
    if job.status == "FAILED":
        return "CHECK_FAILED" if job.stage == "RECONCILE" else "FAILED"
    if job.status == "SUCCEEDED":
        if job.extraction == "not_mentioned":
            return "EMPTY"
        return "CHECKED" if job.extraction == "located" else "MANUAL"
    if job.stage == "RECONCILE":
        return "CHECKING"
    return "QUEUED" if job.status == "QUEUED" else "ANALYZING"


def schedule_mapping(vid, parent_id):
    # An opinion citing a parent is never the parent's own submission.
    return {"d1": parent_id, "d2": vid} if parent_id else {"d1": vid}


def schedule_submissions(patient_ids, mappings):
    return (
        select(
            Job.id,
            Job.mapping,
            Job.status,
            Job.stage,
            Job.last_error,
            Result.validated["status"].as_string().label("extraction"),
        )
        .outerjoin(Result, Result.job_id == Job.id)
        .where(Job.patient_id.in_(patient_ids), Job.mapping.in_(mappings))
        .order_by(Job.created_at.desc(), Job.id)
    )


def signed_candidates(scope, report):
    """Resolve only the latest exact input. No payload, retry or new inference."""
    allow(scope.role == "DOCTOR" and {"audit.read", "report.read"} <= scope.grants)
    v = scope.versions[report.id][0]
    current = {versions[0].id: versions[0] for versions in scope.versions.values()}
    parent_current = not v.parent_id or v.parent_id in current
    job = None
    if scope.ctx.ai and parent_current and report.status == "VERIFIED":
        statement = schedule_submissions(
            [report.patient_id], [schedule_mapping(v.id, v.parent_id)]
        )
        job = scope.db.execute(
            statement.add_columns(
                Job.patient_id, Job.target_id, Job.round_id, Result
            ).limit(1)
        ).first()
    state = report_state(report.status, parent_current, job, scope.ctx.ai)
    evidence = {}
    facts = []
    # Updating the chart requeues reconciliation of the same validated extraction.
    # Its signed quotes remain readable while the worklist is being recomputed.
    if state in ("CHECKED", "CHECKING") and job.extraction == "located":
        result = job.Result
        for item in result.validated["result"]["candidates"]:
            facts.append(extract_fact(item, job, result, current, job, evidence))
    return {
        "versionId": v.id,
        "state": state,
        "facts": facts,
        "evidence": list(evidence.values()),
    }


def recent_report_checks(scope, issues):
    """Bounded worklist projection. No report bodies or candidate payloads."""
    v = ReportVersion
    parent = aliased(ReportVersion)
    reports = scope.db.execute(
        select(
            Report.id,
            Report.code,
            Report.status,
            Report.patient_id,
            v.id.label("vid"),
            v.version,
            v.parent_id,
            latest_report_version(parent).label("parent_current"),
        )
        .select_from(Report)
        .join(v, v.report_id == Report.id)
        .outerjoin(parent, parent.id == v.parent_id)
        .where(
            Report.patient_id.in_(scope.ids),
            Report.kind.in_(("ORIGINAL", "CONSULT")),
            latest_report_version(v),
        )
        .order_by(v.created_at.desc(), v.id)
        .limit(5)
    ).all()
    if not reports:
        return []
    jobs = {}
    for job in scope.db.execute(
        schedule_submissions(
            {r.patient_id for r in reports},
            [schedule_mapping(r.vid, r.parent_id) for r in reports],
        )
    ):
        jobs.setdefault(job.mapping.get("d2") or job.mapping["d1"], job)
    checks = []
    for r in reports:
        j = jobs.get(r.vid)
        pending = [f.id for f in issues if r.vid in f.basis.get("versionIds", ())]
        checks.append(
            {
                "reportId": r.id,
                "versionId": r.vid,
                "version": r.version,
                "code": r.code,
                "patientId": r.patient_id,
                "patientName": scope.patients[r.patient_id].name,
                "jobId": j.id if j else None,
                "state": report_state(r.status, r.parent_current, j, scope.ctx.ai),
                "pendingCount": len(pending),
                "findingId": pending[0] if len(pending) == 1 else None,
            }
        )
    return checks


def current_report_jobs(ctx, keyword):
    """Choose the latest submission before filtering by outcome or date."""
    allow(ctx.role == "DOCTOR" and "report.read" in ctx.grants)
    v = ReportVersion
    parent = aliased(ReportVersion)
    # Search only the signed version being listed. The text is never projected
    # into a queue row, and a parent match cannot pull in a consultation.
    match_report = True
    if keyword:
        term = keyword.strip()
        match_report = (
            Patient.name.icontains(term, autoescape=True)
            | Report.code.icontains(term, autoescape=True)
            | v.content.icontains(term, autoescape=True)
        )
    # Match the complete schedule input, never a parent cited by another job.
    mapping = case(
        (v.parent_id.is_(None), func.jsonb_build_object("d1", v.id)),
        else_=func.jsonb_build_object("d1", v.parent_id, "d2", v.id),
    )
    return (
        select(
            Job.id.label("job_id"),
            Report.id.label("report_id"),
            Report.code,
            v.id.label("vid"),
            v.version,
            Patient.name.label("patient_name"),
            func.row_number()
            .over(partition_by=v.id, order_by=(Job.created_at.desc(), Job.id))
            .label("position"),
        )
        .select_from(Patient)
        .join(Report, Report.patient_id == Patient.id)
        .join(v, v.report_id == Report.id)
        .outerjoin(parent, parent.id == v.parent_id)
        .join(Job, (Job.patient_id == Patient.id) & (Job.mapping == mapping))
        .where(
            patient_filter(ctx),
            match_report,
            Report.kind.in_(("ORIGINAL", "CONSULT")),
            Report.status == "VERIFIED",
            latest_report_version(v),
            latest_report_version(parent),
        )
        .subquery()
    )


def report_context(ctx, records):
    """Only direct plan sources. A visit or a single task cannot clear a report."""
    reports = {}
    for row in records:
        info = {
            "reportId": row.report_id,
            "code": row.code,
            "versionId": row.vid,
            "version": row.version,
            "patientName": row.patient_name,
        }
        reports[row.vid] = info
    if not reports or "followup.read" not in ctx.grants:
        return reports
    for info in reports.values():
        info["followup"] = {"decisions": 0, "tasks": 0, "drafts": 0, "roundId": None}
    current = (Round.status == "OPEN") & Plan.status.in_(("ACTIVE", "PENDING_REVIEW"))
    open_round = case((current, Round.id))
    summary = (
        select(
            Plan.source_version_id,
            func.count(Decision.id.distinct()),
            func.count(Task.id.distinct()).filter(current),
            func.count(Plan.id.distinct()).filter(
                current & (Plan.status == "PENDING_REVIEW")
            ),
            func.count(open_round.distinct()),
            func.min(open_round),
        )
        .select_from(Plan)
        .join(Round, Round.id == Plan.round_id)
        .outerjoin(
            Decision,
            (Decision.round_id == Round.id)
            & (Decision.snapshot["plan"].as_string() == Plan.id)
            & Decision.decision.in_(("CONFIRM_PLAN", "CHANGE_PLAN")),
        )
        .outerjoin(Task, (Task.plan_id == Plan.id) & Task.status.in_(LIVE))
        .where(
            Plan.source_version_id.in_(reports),
            Round.patient_id.in_(select(Patient.id).where(patient_filter(ctx))),
        )
        .group_by(Plan.source_version_id)
    )
    for vid, decisions, tasks, drafts, n, rid in ctx.db.execute(summary):
        reports[vid]["followup"] = {
            "decisions": decisions,
            "tasks": tasks,
            "drafts": drafts,
            "roundId": rid if n == 1 else None,
        }
    return reports


def jobs(ctx, q, key):
    admin = ctx.role == "ADMIN"
    config_key = ctx.config.fingerprint()
    if key:
        j = get(ctx.db, Job, key)
        ctx.patient(j.patient_id)
        detail = job_view(j, job_totals(ctx.db, [j]), config_key)
        show_extraction(ctx, [detail])
        return detail
    outcome = q.get("reportResult")
    extraction = None
    stmt = select(Job)
    terms = []
    valid(outcome or "keyword" not in q)
    if outcome:
        source = current_report_jobs(ctx, q.get("keyword"))
        stmt = stmt.join(source, source.c.job_id == Job.id).add_columns(source)
        terms.append(source.c.position == 1)
        if outcome == "FAILED":
            terms.append(Job.status == "FAILED")
        else:
            extraction = {"EMPTY": "not_mentioned", "LOCATED": "located"}[outcome]
            stmt = stmt.join(Result, Result.job_id == Job.id).add_columns(
                func.jsonb_array_length(Result.validated["result"]["candidates"]).label(
                    "candidate_count"
                )
            )
            terms.extend(
                [
                    Job.status == "SUCCEEDED",
                    Result.validated["status"].as_string() == extraction,
                ]
            )
    elif admin:
        allow(not q.get("patientId"))
    else:
        terms.append(Job.patient_id.in_(select(Patient.id).where(patient_filter(ctx))))
    if q.get("patientId"):
        terms.append(Job.patient_id == q["patientId"])
    if q.get("status"):
        terms.append(Job.status == q["status"])
    if q.get("kind"):
        terms.append(Job.scope == q["kind"])
    day = cast(func.timezone("Asia/Shanghai", Job.created_at), Date)
    if q.get("from"):
        terms.append(day >= date.fromisoformat(q["from"]))
    if q.get("to"):
        terms.append(day <= date.fromisoformat(q["to"]))
    page_number, size = q.get("page", 1), q.get("pageSize", 20)
    stmt = stmt.where(*terms)
    total = ctx.db.scalar(
        stmt.with_only_columns(func.count(), maintain_column_froms=True)
    )
    records = ctx.db.execute(
        stmt.options(defer(Job.payload))
        .order_by(Job.created_at.desc(), Job.id)
        .offset((page_number - 1) * size)
        .limit(size)
    ).all()
    items = [row.Job for row in records]
    totals = job_totals(ctx.db, items)
    views = [job_view(j, totals, config_key, True, admin) for j in items]
    # The report filter already joined the validated result for this page.
    if not outcome:
        show_extraction(ctx, views)
    else:
        reports = report_context(ctx, records)
        for row, view in zip(records, views, strict=True):
            view["report"] = reports[row.vid]
            if extraction:
                view["diagnostics"]["extraction"] = extraction
                view["report"]["candidateCount"] = row.candidate_count
    return {
        "total": total,
        "page": page_number,
        "pageSize": size,
        "items": views,
    }


def retry(ctx, b, key):
    require(ctx.ai, "推理未配置或已关闭")
    j = ctx.db.get(Job, key, with_for_update=True)
    require(j, "核查任务不存在", "NOT_FOUND", 404)
    if ctx.role != "ADMIN":
        ctx.patient(j.patient_id)
    current(j, b)
    if ctx.operation == "rerun":
        migrating = transferable(j, ctx.config.fingerprint())
        require(
            migrating or j.status not in ("RUNNING", "QUEUED"), "任务已在执行或排队中"
        )
        doc = get(
            ctx.db,
            Report,
            get(ctx.db, ReportVersion, j.version_ids[-1]).report_id,
        )
        require(doc.status != "STALE", "补充件已失效，请重新选择核查范围")
        values = request_values(
            ctx,
            doc,
            latest(ctx.db, doc),
            get(ctx.db, Round, j.round_id) if j.round_id else None,
            scope=j.scope,
        )
        active = ctx.db.scalar(
            select(Job.id)
            .where(
                Job.patient_id == j.patient_id,
                Job.config_key == values["config_key"],
                Job.round_id == values["round_id"],
                Job.target_id == values["target_id"],
                Job.mapping == values["mapping"],
                Job.status.in_(["QUEUED", "RUNNING"]),
            )
            .limit(1)
        )
        require(not active, "相同原件和核查范围已有在途任务")
        # A first run for a new input/configuration uses its normal key, so
        # an immediate rescan does not launch a duplicate. Only a deliberate
        # repeat of an already reserved request needs a separate generation.
        if ctx.db.scalar(
            select(Job.id).where(Job.request_key == values["request_key"])
        ):
            values["request_key"] = digest([values["request_key"], j.id, j.version])
        values["retry_of"] = j.id
        new = reserve(ctx, [values])[0]
        if migrating:
            if j.lease_token:
                finish_attempt(ctx.db, j, "CONFIG_CHANGED")
            ctx.change(
                j,
                status="CANCELLED",
                last_error="CONFIG_CHANGED",
                lease_until=None,
                lease_token=None,
                finished_at=now(),
            )
        else:
            ctx.change(j)
        return new.ref()
    require(
        j.status == "FAILED" and j.last_error != "IDENTIFIER_IN_TEXT",
        "请先核对文档与任务状态",
    )
    require(
        not changed_provider(j, ctx.config.fingerprint()),
        "配置已改变，请由主管重新发起核查",
    )
    require(fresh(ctx.db, j), "原文或目标对照已变化，请重新发起核查")
    ctx.change(
        j,
        status="QUEUED",
        available_at=now(),
        failures=0,
        last_error=None,
        finished_at=None,
    )
    return {"jobId": j.id}


handlers = {
    "createJob": scan,
    "job": jobs,
    "jobs": jobs,
    "retryJob": retry,
    "rerun": retry,
}
