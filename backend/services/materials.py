"""Receipt of materials, submission and requests for evidence are not medical completion."""

from backend.errors import allow, current, require, valid
from backend.models.clinical import Report, Round
from backend.models.execution import Activity, Handover, Task
from backend.models.work import Finding, Job

from .coordination import pending
from .core import get, one, rows
from .documents import has_supplement, in_round, refresh_pending_suggestions
from .inference_input import latest
from .jobs import recheck
from .material_lineage import active_materials
from .plans import current_plan, decision
from .scope import Scope


def materials(s, r, ids):
    active, versions = active_materials(
        (d, s.versions[d.id][0]) for d in s.reports.values() if in_round(s, d, r.id)
    )
    require(
        ids and len(ids) == len(set(ids)) and set(ids) == set(active),
        "材料集已变化，请重新核对全部当前版本",
        "EVIDENCE_CHANGED",
    )
    require(all(d.status == "VERIFIED" for d, _ in active.values()), "尚有材料未核验")
    return {key: v for key, (_, v) in active.items()}, versions


def request(ctx, t, vid, reason):
    r = get(ctx.db, Round, t.round_id)
    current_plan(ctx, r)
    require(
        t.owner_id and t.status in ("IN_PROGRESS", "PENDING_REVIEW"),
        "需先由责任护士签收",
    )
    if vid:
        s = Scope(ctx, r.patient_id)
        report = next(
            (
                d
                for d in s.reports.values()
                if s.versions[d.id][0].id == vid
                and d.kind in ("RECHECK", "SUPPLEMENT")
                and in_round(s, d, r.id)
            ),
            None,
        )
        valid(report, "材料并非本轮当前版本")
        require(report.status != "STALE", "原件已更正，请按最新版本补充")
        require(
            not has_supplement(ctx.db, r.id, vid), "已有补充材料，请选择该目标最新版本"
        )
    for a in rows(
        ctx.db, Activity, Activity.task_id == t.id, Activity.kind == "SUPPLEMENT"
    ):
        require(a.status != "OPEN", "已存在待补充要求")
        if a.status == "SUBMITTED":
            ctx.change(a, status="SUPERSEDED")
    ctx.add(
        Activity,
        actor_id=ctx.actor,
        task_id=t.id,
        kind="SUPPLEMENT",
        report_version_id=vid,
        content=reason,
    )
    ctx.change(t, status="IN_PROGRESS")
    ctx.change(r)
    ctx.to_round(r, "请补充复查材料")
    ctx.notify(
        t.owner_id,
        "NURSE",
        "补证待跟进",
        "/nurse/tasks/" + r.id,
        r.patient_id,
        work=True,
        round_id=r.id,
    )
    if ctx.role == "DOCTOR":
        decision(
            ctx, r, "REQUEST_SUPPLEMENT", reason, [vid] if vid else [], owner=t.owner_id
        )
    return r.ref()


def check(ctx, b, key):
    d = get(ctx.db, Report, key)
    allow(d.round_id and d.kind in ("RECHECK", "SUPPLEMENT"))
    t = one(ctx.db, Task, Task.round_id == d.round_id)
    allow(t)
    ctx.task(t.id, active=True)
    current(d, b)
    require(d.status == "PENDING_CHECK", "材料已处理")
    if ctx.operation == "returnReport":
        request(ctx, t, latest(ctx.db, d).id, b["reason"])
        ctx.change(d, status="NEEDS_SUPPLEMENT", check_note=b["reason"])
    else:
        ctx.change(d, status="VERIFIED", check_note=b["comment"])
        ctx.change(t)
        ctx.change(get(ctx.db, Round, d.round_id))
        refresh_pending_suggestions(ctx, d.round_id)
        ctx.to_round(get(ctx.db, Round, d.round_id), "材料已核对")
    recheck(ctx, d.patient_id)
    return d.ref()


def supplement(ctx, b, key):
    r = ctx.round(key)
    current(r, b)
    t = one(ctx.db, Task, Task.round_id == r.id)
    require(t, "本轮未登记任务")
    if b.get("findingId"):
        ctx.can("audit.review")
        f = get(ctx.db, Finding, b["findingId"])
        require(
            f.round_id == r.id
            and f.kind == "INSUFFICIENT"
            and f.status == "PENDING_REVIEW"
            and f.job_id
        )
        valid(
            b["reportVersionId"] == get(ctx.db, Job, f.job_id).version_ids[-1],
            "请针对该事项所核查的报告版本要求补证",
        )
        ctx.change(f, status="CONFIRMED", note="已要求补证")
    return request(ctx, t, b["reportVersionId"], b["reason"])


def clear_for_review(ctx, t):
    require(
        not one(
            ctx.db,
            Activity,
            Activity.task_id == t.id,
            Activity.kind == "SUPPLEMENT",
            Activity.status == "OPEN",
        ),
        "尚在等待补证",
    )
    require(
        not one(
            ctx.db, Handover, Handover.task_id == t.id, Handover.status == "PENDING"
        ),
        "请先办结交接",
    )
    require(not pending(ctx.db, t), "请先办结改期申请")


def submit_review(ctx, b, key):
    t = ctx.task(key, active=True)
    current(t, b)
    r = get(ctx.db, Round, t.round_id)
    clear_for_review(ctx, t)
    materials(Scope(ctx, r.patient_id), r, b["reportVersionIds"])
    ctx.change(t, status="PENDING_REVIEW")
    ctx.add(
        Activity,
        task_id=t.id,
        actor_id=ctx.actor,
        kind="REVIEW_SUBMISSION",
        status="RECORDED",
        content=b["comment"],
        submission={
            "author": ctx.user.name,
            "versionIds": b["reportVersionIds"],
            "taskVersion": t.version,
        },
    )
    ctx.change(r)
    ctx.notify(
        get_doctor(ctx, r),
        "DOCTOR",
        "复查结果待审核",
        "/doctor/followups/" + r.id,
        r.patient_id,
        work=True,
        round_id=r.id,
    )
    recheck(ctx, r.patient_id)
    return t.ref()


def get_doctor(ctx, r):
    from backend.models.identity import Patient

    return get(ctx.db, Patient, r.patient_id).doctor_id


handlers = {
    "verify": check,
    "returnReport": check,
    "supplement": supplement,
    "submitReview": submit_review,
}
