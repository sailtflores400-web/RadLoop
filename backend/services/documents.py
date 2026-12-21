from datetime import date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import select

from backend.errors import allow, current, require, valid
from backend.models.base import now, uid
from backend.models.clinical import (
    Decision,
    Examination,
    Link,
    Recommendation,
    Report,
    ReportVersion,
    Round,
    Target,
)
from backend.models.execution import Activity, Task
from backend.models.work import Finding

from .core import get, one, rows
from .facts import exam_key
from .files import attach, file_view
from .inference_input import latest
from .jobs import enqueue, recheck, signed_candidates
from .longitudinal import source_rounds, source_versions
from .material_lineage import report_rounds
from .query import match, page
from .scope import Scope


def version_view(s, d, v):
    view = dict(
        **v.view(
            "report_id content signed_at file_ids target_ids conclusion previous_version_id"
        ),
        patientId=d.patient_id,
        receivedAt=v.created_at.isoformat(),
    )
    if s.role != "DOCTOR":
        view["targetIds"] = [i for i in v.target_ids if i in s.targets]
        if s.role == "PATIENT":
            view["previousVersionId"] = None
    return view


def report_view(s, d, rid=None, version=None):
    v = version or s.versions[d.id][0]
    if not rid:
        rid = d.round_id
        if s.role != "DOCTOR" and rid not in s.rounds:
            rid = next((link.round_id for link in s.links.get(v.id, [])), None)
    r = s.rounds.get(rid)
    t = s.task_for.get(rid)
    target = s.targets.get(
        r.target_id if r else v.target_ids[0] if len(v.target_ids) == 1 else None
    )
    exam = s.exams[d.examination_id]
    view = d.view("patient_id code kind source status check_note")
    if s.role == "PATIENT":
        view["checkNote"] = ""
    return dict(
        **view,
        **exam.fields("hospital exam exam_date"),
        roundId=rid,
        shared=d.round_id != rid,
        currentVersionId=v.id,
        current=version_view(s, d, v),
        patient=s.patient_ref(d.patient_id),
        files=[file_view(s.files[i]) for i in v.file_ids if i in s.files],
        taskId=t.id if t else None,
        ownerId=t.owner_id if t else None,
        target=s.target_view(target) if target else None,
        supplementsVersionId=v.parent_id,
    )


def in_round(s, d, rid):
    return d.round_id == rid or rid in report_rounds(s, d, s.versions[d.id][0])


def reports(ctx, q, key):
    if key:
        d = get(ctx.db, Report, key)
        s = Scope(ctx, d.patient_id)
        allow(key in s.reports)
        if ctx.operation == "documentVersions":
            return [
                version_view(s, d, v)
                for v in s.versions[d.id]
                if ctx.role == "DOCTOR" or v == s.versions[d.id][0]
            ]
        data = report_view(s, d)
        if q.get("includeReview") == "1":
            allow(s.role == "DOCTOR")
            parent = data["supplementsVersionId"]
            if parent and (sources := source_versions(s, {parent})):
                data["parentSource"] = sources[0]
            if "followup.read" in s.grants:
                data["sourceRounds"] = source_rounds(s, data["currentVersionId"])
            if "audit.read" in s.grants and d.kind in ("ORIGINAL", "CONSULT"):
                data["scheduleReview"] = signed_candidates(s, d)
        return data
    s = Scope(ctx, q.get("patientId"))
    result = []
    rid = q.get("roundId")
    for d in s.reports.values():
        p = s.patients[d.patient_id]
        e = s.exams[d.examination_id]
        if rid and not (rid in s.rounds and in_round(s, d, rid)):
            continue
        if match(
            q,
            p.number,
            p.name,
            d.code,
            e.hospital,
            e.exam,
            status=d.status,
            kind=d.kind,
            when=e.exam_date,
        ):
            result.append(d)
    data = page(q, result)
    if not data["items"]:
        return data
    # Staff with restricted visibility, patients and round filters may already
    # need exact versions to decide access. Never page ahead of those checks.
    versions = (
        s.versions_for([d.id for d in data["items"]])
        if s.role == "DOCTOR" and not rid
        else s.versions
    )
    data["items"] = [report_view(s, d, rid, versions[d.id][0]) for d in data["items"]]
    return data


def check_date(exam_date, signed):
    valid(
        date.fromisoformat(exam_date) <= datetime.now(ZoneInfo("Asia/Shanghai")).date(),
        "不能录入未来检查",
    )
    if not signed:
        return None
    stamp = datetime.fromisoformat(signed)
    valid(
        stamp <= now()
        and stamp.astimezone(ZoneInfo("Asia/Shanghai")).date().isoformat() >= exam_date,
        "签发日期不能早于检查日期或晚于现在",
    )
    return stamp


def target_ids(ctx, pid, ids):
    valid(len(ids) == len(set(ids)))
    valid(
        len(rows(ctx.db, Target, Target.patient_id == pid, Target.id.in_(ids)))
        == len(ids),
        "目标与档案不匹配",
    )
    return ids


def sign(ctx, b, key, source="HOSPITAL", round_id=None):
    p = ctx.patient(b["patientId"])
    signed = check_date(b["examDate"], b.get("signedAt"))
    targets = target_ids(ctx, p.id, b["targetIds"])
    parent = b["parentVersionId"]
    if parent:
        v = get(ctx.db, ReportVersion, parent)
        d = get(ctx.db, Report, v.report_id)
        valid(
            b["kind"] == "CONSULT"
            and d.kind == "ORIGINAL"
            and d.patient_id == p.id
            and latest(ctx.db, d).id == parent
        )
        valid(
            get(ctx.db, Examination, d.examination_id).exam_date
            <= date.fromisoformat(b["examDate"])
        )
        valid(
            v.signed_at and signed and v.signed_at <= signed,
            "会诊不能引用签发时尚不存在的报告",
        )
        valid(not targets or set(targets) <= set(v.target_ids))
        targets = targets or v.target_ids
    if b["kind"] == "ORIGINAL":
        valid(b["conclusion"] == "UNSPECIFIED")
    exam = ctx.add(
        Examination,
        patient_id=p.id,
        hospital=b["hospital"],
        exam=b["exam"],
        exam_date=date.fromisoformat(b["examDate"]),
        recorded_by=ctx.actor,
    )
    d = ctx.add(
        Report,
        patient_id=p.id,
        examination_id=exam.id,
        round_id=round_id,
        code=b["code"],
        kind=b["kind"],
        source=source,
        status="VERIFIED",
        author_id=ctx.actor,
    )
    v = ctx.add(
        ReportVersion,
        report_id=d.id,
        content=b["content"],
        signed_at=signed,
        target_ids=targets,
        author_id=ctx.actor,
        conclusion=b["conclusion"],
        parent_id=parent,
    )
    enqueue(ctx, d, v)
    if d.kind == "CONSULT" and v.conclusion == "CONFIRMED":
        for issue in rows(
            ctx.db,
            Finding,
            Finding.patient_id == p.id,
            Finding.status == "PENDING_REVIEW",
        ):
            if (
                parent
                and parent in issue.basis["versionIds"]
                and issue.kind in ("MISSING", "PLAN_CHANGE", "DATA_GAP")
                and not issue.basis.get("decision")
            ):
                ctx.change(issue, status="STALE", note="收到关联正式会诊，需重新核对")
        recheck(ctx, p.id)
    return d.ref()


def has_supplement(db, round_id, parent):
    # A single exam can support several independently owned purposes. A sibling
    # round's supplement does not replace the parent on this target.
    return (
        db.scalar(
            select(Report.id)
            .join(ReportVersion, ReportVersion.report_id == Report.id)
            .where(
                Report.round_id == round_id,
                Report.status != "STALE",
                ReportVersion.parent_id == parent,
            )
            .limit(1)
        )
        is not None
    )


def submit(ctx, b, key):
    t = ctx.task(b["taskId"], active=True)
    current(t, b)
    r = get(ctx.db, Round, t.round_id)
    require(r.status == "OPEN")
    signed = check_date(b["examDate"], b.get("signedAt"))
    parent = b["supplementsVersionId"]
    pending = one(
        ctx.db,
        Activity,
        Activity.task_id == t.id,
        Activity.kind == "SUPPLEMENT",
        Activity.status == "OPEN",
    )
    if pending and pending.report_version_id:
        require(parent == pending.report_version_id, "须回应指定补证版本")
    if parent:
        v = get(ctx.db, ReportVersion, parent)
        old = get(ctx.db, Report, v.report_id)
        valid(
            old.patient_id == r.patient_id
            and old.kind in ("RECHECK", "SUPPLEMENT")
            and (
                old.round_id == r.id
                or (
                    old.status == "VERIFIED"
                    and one(
                        ctx.db,
                        Link,
                        Link.round_id == r.id,
                        Link.report_version_id == v.id,
                    )
                )
            )
            and latest(ctx.db, old).id == v.id,
            "补充版本不属于本轮或已经失效",
        )
        require(old.status != "STALE", "原件已更正，请按最新版本补充")
        # A valid document link does not authorize rebinding an execution task.
        require(
            t.examination_id == old.examination_id,
            "补充原件与本轮登记的检查不一致，请联系主管医生核实",
        )
        exam = get(ctx.db, Examination, old.examination_id)
        valid(
            exam.exam_date.isoformat() == b["examDate"]
            and exam.hospital == b["hospital"],
            "补充材料须沿用原检查日期和医院，签发时间请单独填写。如原登记有误，请联系医护人员核实",
        )
        valid(
            not v.signed_at or not signed or v.signed_at <= signed,
            "补充材料不能引用之后签发的原件",
        )
        require(
            not has_supplement(ctx.db, r.id, v.id),
            "已有补充材料，请核对最新版本",
        )
    else:
        from backend.models.clinical import Plan

        if t.examination_id:
            exam = get(ctx.db, Examination, t.examination_id)
            valid(
                exam.exam_date.isoformat() == b["examDate"]
                and exam.hospital == b["hospital"],
                "请核实检查日期与医院，与本轮已登记的检查不一致。请对照原件或联系医护人员核实",
            )
        else:
            exam = ctx.add(
                Examination,
                patient_id=t.patient_id,
                hospital=b["hospital"],
                exam=get(ctx.db, Plan, t.plan_id).exam,
                exam_date=date.fromisoformat(b["examDate"]),
                recorded_by=ctx.actor,
            )
    d = ctx.add(
        Report,
        patient_id=t.patient_id,
        round_id=r.id,
        examination_id=exam.id,
        code=("S-" if parent else "R-") + uid()[:10],
        kind="SUPPLEMENT" if parent else "RECHECK",
        source="PATIENT" if ctx.role == "PATIENT" else "HOSPITAL",
        status="PENDING_CHECK",
        author_id=ctx.actor,
    )
    attach(ctx, b["fileIds"], report_id=d.id)
    v = ctx.add(
        ReportVersion,
        report_id=d.id,
        content=b["content"],
        signed_at=signed,
        file_ids=b["fileIds"],
        target_ids=[],
        author_id=ctx.actor,
        conclusion="UNSPECIFIED",
        parent_id=parent,
    )
    if pending:
        ctx.change(pending, status="SUBMITTED")
    ctx.change(t, examination_id=exam.id)
    ctx.change(r)
    ctx.notify(
        t.owner_id,
        "NURSE",
        "新材料待核对",
        "/nurse/reports/" + d.id,
        r.patient_id,
        work=True,
        round_id=r.id,
    )
    enqueue(ctx, d, v, round_row=r)
    return d.ref()


def refresh_pending_suggestions(ctx, rid):
    # The evidence available for review changed. Make old approval forms
    # refresh even if inference is disabled, delayed or fails.
    for rec in rows(
        ctx.db,
        Recommendation,
        Recommendation.round_id == rid,
        Recommendation.status == "PENDING_REVIEW",
    ):
        ctx.change(rec)
    # A correction or dismissal from the audit detail uses the issue version
    # rather than the recommendation version. Fence both forms together.
    for issue in rows(
        ctx.db,
        Finding,
        Finding.round_id == rid,
        Finding.kind == "NEXT_ROUND",
        Finding.status == "PENDING_REVIEW",
    ):
        ctx.change(issue)


def link(ctx, b, key):
    r = ctx.round(key)
    current(r, b)
    t = one(ctx.db, Task, Task.round_id == r.id, Task.status == "IN_PROGRESS")
    require(t and r.status == "OPEN", "仅执行中可关联")
    v = get(ctx.db, ReportVersion, b["reportVersionId"])
    d = get(ctx.db, Report, v.report_id)
    valid(
        d.patient_id == r.patient_id
        and d.round_id
        and d.kind in ("RECHECK", "SUPPLEMENT")
        and d.round_id != r.id
        and d.status == "VERIFIED"
        and get(ctx.db, Round, d.round_id).target_id != r.target_id
        and latest(ctx.db, d).id == v.id,
        "仅可关联同档案其他目标的当前核验版本",
    )
    from backend.models.clinical import Plan

    valid(
        exam_key(get(ctx.db, Examination, d.examination_id).exam)
        == exam_key(get(ctx.db, Plan, t.plan_id).exam)
    )
    require(
        not t.examination_id or t.examination_id == d.examination_id,
        "本轮已登记另一检查，请先核实实际检查",
    )
    ctx.add(
        Link,
        round_id=r.id,
        report_version_id=v.id,
        doctor_id=ctx.actor,
        comment=b["comment"],
    )
    ctx.add(
        Decision,
        round_id=r.id,
        patient_id=r.patient_id,
        doctor_id=ctx.actor,
        decision="LINK_EVIDENCE",
        comment=b["comment"],
        evidence_ids=[v.id],
        snapshot={"target": r.target_id, "plan": t.plan_id, "versions": [v.id]},
    )
    ctx.change(r)
    ctx.change(t, examination_id=d.examination_id)
    refresh_pending_suggestions(ctx, r.id)
    enqueue(ctx, d, v, round_row=r)
    return r.ref()


handlers = {
    "documents": reports,
    "reports": reports,
    "report": reports,
    "documentVersions": reports,
    "signReport": sign,
    "submitReport": submit,
    "linkEvidence": link,
}
