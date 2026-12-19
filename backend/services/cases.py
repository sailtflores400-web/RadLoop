from backend.errors import allow, current, require, valid
from backend.models.base import uid
from backend.models.clinical import (
    Case,
    CaseVersion,
    Plan,
    Publication,
    Receipt,
    Report,
    ReportVersion,
    Round,
    Target,
)

from .core import get, one, rows
from .files import attach, file_view
from .query import bounds, match, page
from .scope import Scope, current_case_publication


def case_version(s, v):
    data = {**v.view("case_id author_id reason"), **v.data}
    if s.role != "DOCTOR":
        data["reason"] = ""
        if "report.read" not in s.grants:
            data.update(reportIds=[], reportVersionIds=[])
    return data


def publication(s, v):
    p = s.case_pubs.get(v.id)
    if not p:
        return None, None
    r = s.receipts.get(p.id)
    pub = dict(
        **p.view("case_version_id case_id publisher_id status reason"),
        publisherName=s.name(p.publisher_id),
    )
    receipt = dict(
        **(r or p).view(),
        publicationId=p.id,
        caseVersionId=v.id,
        patientId=p.patient_id,
        status="ACKNOWLEDGED" if r else "PENDING",
        receivedAt=r.created_at.isoformat() if r else None,
        userId=r.user_id if r else None,
    )
    return pub, receipt


def case_view(s, c):
    v = s.case_versions[c.id][0]
    pub, receipt = publication(s, v)
    r = s.case_rounds.get(c.id) if "followup.read" in s.grants else None
    task = s.task_for.get(r.id) if r else None
    return dict(
        **c.view("number patient_id doctor_id status"),
        patient=s.patient_ref(c.patient_id),
        currentVersionId=v.id,
        current=case_version(s, v),
        publication=pub,
        receipt=receipt,
        roundId=r.id if r else None,
        taskStatus=task.status if task else None,
        files=[file_view(s.files[i]) for i in v.data["fileIds"]],
    )


def cases(ctx, q, key):
    if key:
        c = get(ctx.db, Case, key)
        s = Scope(ctx, c.patient_id)
        allow(key in s.cases)
        if ctx.operation == "versions":
            out = []
            for v in s.case_versions[key]:
                pub, receipt = publication(s, v)
                out.append(dict(**case_version(s, v), publication=pub, receipt=receipt))
            return out
        return case_view(s, c)
    s = Scope(ctx, q.get("patientId"))
    result = []
    for c in s.cases.values():
        row = case_view(s, c)
        if match(
            q,
            c.number,
            row["patient"]["name"],
            row["patient"]["number"],
            row["current"]["exam"],
            status=c.status,
            kind=(row["receipt"] or {}).get("status"),
            when=c.created_at,
        ):
            result.append(row)
    return page(q, result)


def verify_links(ctx, b):
    if b["period"]:
        bounds(b["period"])
    if b["targetId"]:
        valid(get(ctx.db, Target, b["targetId"]).patient_id == b["patientId"])
    ids, versions = b["reportIds"], b["reportVersionIds"]
    valid(len(ids) == len(set(ids)) == len(versions) == len(set(versions)))
    if not ids:
        return
    ctx.can("report.read")
    reports = rows(ctx.db, Report, Report.id.in_(ids))
    valid(
        len(reports) == len(ids)
        and all(
            d.patient_id == b["patientId"] and d.status == "VERIFIED" for d in reports
        )
    )
    latest = {}
    for v in rows(ctx.db, ReportVersion, ReportVersion.report_id.in_(ids)):
        latest.setdefault(v.report_id, v.id)
    require(
        [latest.get(i) for i in ids] == versions,
        "关联报告已更新或配对不符，请核对最新版本",
    )


def check_basis(ctx, pid, tid, case_id, version_id):
    if not case_id:
        valid(not version_id, "病例单版本缺少对应单据")
        return
    ctx.can("caseSheet.read")
    record = get(ctx.db, Case, case_id)
    valid(
        record.patient_id == pid and record.status == "PUBLISHED",
        "仅可关联同一档案已发布的病例单",
    )
    release = one(
        ctx.db,
        Publication,
        Publication.case_id == case_id,
        Publication.patient_id == pid,
        current_case_publication(),
    )
    require(
        release and release.case_version_id == version_id,
        "病例单已更新，请重新核对当前公开版本",
    )
    v = get(ctx.db, CaseVersion, version_id)
    valid(
        not v.data["targetId"] or v.data["targetId"] == tid,
        "病例单与本轮目标标识不一致",
    )


def link_round(ctx, case, version):
    """Keep navigation current without rewriting the basis of any confirmed plan."""
    target = version.data["targetId"]
    if version.version > 1:
        for r in rows(ctx.db, Round, Round.case_id == case.id):
            if r.target_id != target:
                ctx.change(r, case_id=None)
    if not target:
        return
    r = one(
        ctx.db,
        Round,
        Round.patient_id == case.patient_id,
        Round.target_id == target,
        Round.status == "OPEN",
    )
    if (
        r
        and not r.case_id
        and one(ctx.db, Plan, Plan.round_id == r.id, Plan.status == "ACTIVE")
    ):
        ctx.change(r, case_id=case.id)


def public(ctx, c, v):
    ctx.can("caseSheet.publish")
    verify_links(ctx, v.data)
    release = ctx.add(
        Publication,
        case_id=c.id,
        case_version_id=v.id,
        publisher_id=ctx.actor,
        patient_id=c.patient_id,
    )
    ctx.change(c, status="PUBLISHED")
    link_round(ctx, c, v)
    ctx.to_patient(
        c.patient_id,
        "病例单待确认",
        "/patient/cases/" + c.id,
        publication_id=release.id,
    )


def write(ctx, b, key):
    op = ctx.operation
    data = b.get("draft") or {
        k: v for k, v in b.items() if k not in ("expectedVersion", "reason")
    }
    cid = key or b.get("caseId")
    inherited = []
    version = 1
    if cid:
        c = get(ctx.db, Case, cid)
        ctx.patient(c.patient_id)
        current(c, b)
        require(c.status == ("PUBLISHED" if op == "correct" else "DRAFT"))
        valid(data["patientId"] == c.patient_id, "禁止更换病例档案")
        prev = one(ctx.db, CaseVersion, CaseVersion.case_id == c.id)
        version = prev.version + 1
        inherited = prev.data["fileIds"]
        if op == "correct":
            p = one(
                ctx.db,
                Publication,
                Publication.case_id == cid,
                Publication.status == "PUBLISHED",
            )
            ctx.change(p, status="SUPERSEDED", reason=b["reason"])
        ctx.change(c)
    else:
        patient = ctx.patient(data["patientId"])
        c = ctx.add(
            Case,
            patient_id=patient.id,
            doctor_id=ctx.actor,
            number="BL-" + uid()[:12],
            status="DRAFT",
        )
    verify_links(ctx, data)
    attach(ctx, data["fileIds"], case_id=c.id, inherited=inherited)
    v = ctx.add(
        CaseVersion,
        case_id=c.id,
        version=version,
        data=data,
        author_id=ctx.actor,
        reason=b.get("reason", ""),
    )
    if op in ("publishForm", "correct"):
        public(ctx, c, v)
    return c.ref()


def action(ctx, b, key):
    c = get(ctx.db, Case, key)
    ctx.patient(c.patient_id)
    current(c, b)
    op = ctx.operation
    if op in ("publish", "deleteCase"):
        require(c.status == "DRAFT")
        if op == "deleteCase":
            ctx.change(c, status="VOIDED")
            return {"message": "草稿已废弃"}
        public(ctx, c, one(ctx.db, CaseVersion, CaseVersion.case_id == key))
    else:
        require(c.status == "PUBLISHED", "该版本已停止公开")
        pub = one(
            ctx.db,
            Publication,
            Publication.case_id == key,
            Publication.patient_id == c.patient_id,
            Publication.status == "PUBLISHED"
            if op == "withdraw"
            else current_case_publication(),
        )
        if op == "withdraw":
            ctx.change(pub, status="WITHDRAWN", reason=b["reason"])
            ctx.change(c, status="WITHDRAWN")
        else:
            require(pub and pub.id == b["publicationId"], "发布已更新")
            ctx.proof["publication"] = pub.id
            ctx.add(
                Receipt,
                publication_id=pub.id,
                patient_id=c.patient_id,
                user_id=ctx.actor,
            )
            ctx.change(c)
    return c.ref()


handlers = {
    "cases": cases,
    "case": cases,
    "preview": cases,
    "versions": cases,
    "createCase": write,
    "updateCase": write,
    "correct": write,
    "publishForm": write,
    "publish": action,
    "deleteCase": action,
    "withdraw": action,
    "acknowledge": action,
}
