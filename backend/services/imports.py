"""CSV is transport. Rows invoke the same operations and never certify coverage."""

from datetime import date, datetime

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from backend.errors import Rejected, allow, current, require, valid
from backend.models.clinical import Report, ReportVersion, Target
from backend.models.execution import Appointment, ImportBatch, Task
from backend.models.identity import Patient

from .coordination import external
from .core import digest, get, one, rows
from .documents import sign
from .facts import exam_key
from .jobs import recheck
from .plans import bookings, current_plan, register_task
from .query import in_period, match, page


def list_batches(ctx, q, key):
    admin = ctx.role == "ADMIN"
    conditions = [] if admin else [ImportBatch.actor_id == ctx.actor]
    result = []
    for item in rows(ctx.db, ImportBatch, *conditions):
        name = "已隐藏" if admin else item.file_name
        coverage = f"成功 {item.count - len(item.failed)} / {item.count} 行。不能据此认定台账完整"
        if match(
            q,
            name,
            coverage,
            status=item.status,
            kind=item.source,
            when=item.created_at,
        ):
            result.append(
                dict(
                    **item.view("source status count retry_of"),
                    coverage=coverage,
                    fileName=name,
                    errors=[] if admin else item.errors,
                )
            )
    return page(q, result)


def cell(row, k, limit=80):
    value = row.get(k, "")
    valid(value.strip() and len(value) <= limit)
    return value if k == "content" else value.strip()


def reference_maps(db, data, people):
    # Resolve explicit external identifiers once for all authorized patients in this batch.
    ids = [p.id for p in people.values()]
    requested = {
        row.get("targetIdentifier") for row in data if row.get("targetIdentifier")
    }
    codes = {row.get("parentCode") for row in data if row.get("parentCode")}
    targets = (
        {
            (t.patient_id, t.identifier): t
            for t in rows(
                db, Target, Target.patient_id.in_(ids), Target.identifier.in_(requested)
            )
        }
        if requested
        else {}
    )
    parents = {}
    if codes:
        stmt = (
            select(Report, ReportVersion)
            .join(ReportVersion, ReportVersion.report_id == Report.id)
            .where(
                Report.patient_id.in_(ids),
                Report.code.in_(codes),
                Report.kind == "ORIGINAL",
            )
            .order_by(ReportVersion.version.desc())
        )
        for d, v in db.execute(stmt):
            parents.setdefault((d.patient_id, d.code), v)
    return targets, parents


def apply_row(ctx, source, row, people, targets, parents):
    p = people.get(cell(row, "number"))
    allow(p)
    rid = row.get("roundId")
    r = ctx.round(rid) if rid else None
    valid(not r or r.patient_id == p.id and r.status == "OPEN")
    identifier = row.get("targetIdentifier")
    linked = targets.get((p.id, identifier)) if identifier else None
    valid(not identifier or linked and (not r or linked.id == r.target_id))
    target_id = linked.id if linked else r.target_id if r else None
    parent = None
    if row.get("parentCode") or row.get("parentVersion"):
        valid(source == "CONSULT")
        parent = parents.get((p.id, cell(row, "parentCode")))
        valid(
            parent and cell(row, "parentVersion") == str(parent.version),
            "找不到当前对照原件",
        )
    if source == "LEDGER":
        valid(r)
        register_task(ctx, r, "医生核实台账后补登记")
        return
    day = date.fromisoformat(cell(row, "date"))
    valid(day.isoformat() == row["date"])
    if source == "APPOINTMENT":
        ctx.can("followup.plan")
        if not r:
            valid(linked, "独立预约须明确目标")
            external(
                ctx,
                {
                    "patientId": p.id,
                    "targetId": target_id,
                    "date": day.isoformat(),
                    **{k: cell(row, k) for k in ("slot", "hospital", "exam", "code")},
                },
                None,
            )
            return
        plan = current_plan(ctx, r)
        valid(not row.get("exam") or exam_key(row["exam"]) == exam_key(plan.exam))
        valid(in_period(day, plan.period))
        require(not bookings(ctx.db, r, plan), "已有可能匹配的预约")
        require(
            not one(ctx.db, Task, Task.round_id == r.id), "已有任务请由责任护士核实预约"
        )
        ctx.add(
            Appointment,
            patient_id=p.id,
            target_id=r.target_id,
            round_id=r.id,
            exam=plan.exam,
            date=day,
            slot=cell(row, "slot"),
            hospital=cell(row, "hospital"),
            code=cell(row, "code") if row.get("code") else "CSV-" + digest(row)[:24],
        )
        ctx.change(r)
        recheck(ctx, p.id)
        return
    signed = row.get("signedAt") or None
    if signed:
        valid(datetime.fromisoformat(signed).tzinfo is not None)
    consult = source == "CONSULT"
    valid(row.get("confirmed", "") in (["", "true", "false"] if consult else [""]))
    conclusion = (
        "CONFIRMED"
        if row.get("confirmed") == "true"
        else "DISCUSSION"
        if consult
        else "UNSPECIFIED"
    )
    sign(
        ctx,
        {
            "patientId": p.id,
            "examDate": day.isoformat(),
            "exam": cell(row, "exam"),
            "hospital": cell(row, "hospital"),
            "code": cell(row, "code"),
            "signedAt": signed,
            "kind": "CONSULT" if consult else "ORIGINAL",
            "conclusion": conclusion,
            "parentVersionId": parent.id if parent else None,
            "targetIds": [target_id] if target_id else [],
            "content": cell(row, "content", 5000),
        },
        None,
        source="IMPORT",
        round_id=rid or None,
    )


def ingest(ctx, b, key):
    if key:
        batch = get(ctx.db, ImportBatch, key)
        allow(batch.actor_id == ctx.actor)
        current(batch, b)
        require(
            batch.failed and not one(ctx.db, ImportBatch, ImportBatch.retry_of == key),
            "没有可重试的失败行",
        )
        data, source, name = batch.failed, batch.source, batch.file_name
        ctx.change(batch)
    else:
        data, source, name = b["rows"], b["source"], b["fileName"]
    numbers = {row.get("number") for row in data}
    people = {
        p.number: p
        for p in rows(
            ctx.db,
            Patient,
            Patient.number.in_(numbers),
            Patient.department_id == ctx.dept,
            Patient.doctor_id == ctx.actor,
        )
    }
    targets, parents = reference_maps(ctx.db, data, people)
    failed, errors, affected = [], [], set()
    for index, row in enumerate(data, 1):
        changes = len(ctx.changes)
        proof = ctx.proof.copy()
        try:
            with ctx.db.begin_nested():
                apply_row(ctx, source, row, people, targets, parents)
            affected.add(people[row["number"].strip()].id)
        except (Rejected, ValueError, IntegrityError) as exc:
            del ctx.changes[changes:]
            code = (
                exc.code
                if isinstance(exc, Rejected)
                else "DUPLICATE"
                if isinstance(exc, IntegrityError)
                else "INVALID_INPUT"
            )
            failed.append(row)
            errors.append(f"第 {index} 行 · {code} · 请核对档案授权、内容及重复登记")
        finally:
            ctx.proof = proof
    ctx.proof["patients"] = sorted(affected)
    status = (
        "FAILED"
        if len(failed) == len(data)
        else "PARTIAL_FAILED"
        if failed
        else "SUCCEEDED"
    )
    return ctx.add(
        ImportBatch,
        actor_id=ctx.actor,
        file_name=name,
        source=source,
        count=len(data),
        status=status,
        failed=failed,
        errors=errors,
        retry_of=key or None,
    ).ref()


handlers = {"imports": list_batches, "import": ingest, "retryImport": ingest}
