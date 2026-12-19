"""Authorized worklist plus immutable, version-resolved evidence."""

from sqlalchemy import func, select

from backend.errors import current, require, valid
from backend.models.clinical import Decision, Recommendation, ReportVersion
from backend.models.execution import Ledger
from backend.models.work import Finding, Job, Result, Support

from .core import digest, get, rows
from .documents import report_view
from .facts import Candidate, period
from .plans import finding
from .query import bounds, match, page
from .scope import Scope
from .views import recommendation, round_view


def summary(ctx, q, key):
    s = Scope(ctx)
    issues = rows(
        ctx.db,
        Finding,
        Finding.patient_id.in_(s.ids),
        Finding.status == "PENDING_REVIEW",
    )
    counts = dict(
        ctx.db.execute(
            select(Job.status, func.count())
            .where(Job.patient_id.in_(s.ids))
            .group_by(Job.status)
        ).all()
    )
    return {
        "patients": len(s.ids),
        "pendingDocs": counts.get("QUEUED", 0) + counts.get("RUNNING", 0),
        "pendingFindings": len(issues),
        "gaps": sum(i.kind == "DATA_GAP" for i in issues),
        "failures": counts.get("FAILED", 0),
        "enabled": ctx.ai,
    }


def view(s, f):
    return dict(
        **f.view(
            "job_id patient_id round_id target_id kind status summary action recommendation_id note signature"
        ),
        versionIds=f.basis["versionIds"],
        patient=s.patient_ref(f.patient_id),
    )


def findings(ctx, q, key):
    s = Scope(ctx, q.get("patientId"))
    items = rows(ctx.db, Finding, Finding.patient_id.in_(s.ids))
    return page(
        q,
        [
            view(s, f)
            for f in items
            if match(
                q,
                f.summary,
                s.patients[f.patient_id].name,
                s.patients[f.patient_id].number,
                roundId=f.round_id,
                kind=f.kind,
                status=f.status,
                when=f.created_at,
            )
        ],
    )


def extract_fact(item, job, result, versions, f, evidence, *, replaced=False):
    refs = []
    for citation in item["evidence"]:
        vid = job.mapping[citation["ref"]]
        v = versions[vid]
        eid = digest([vid, citation["start"], citation["end"]])
        evidence[eid] = dict(
            **result.fields("created_at updated_at version"),
            id=eid,
            documentId=v.report_id,
            documentVersionId=vid,
            documentVersion=v.version,
            patientId=f.patient_id,
            targetId=f.target_id,
            roundId=f.round_id,
            start=citation["start"],
            end=citation["end"],
            quote=citation["quote"],
        )
        refs.append(eid)
    kind = (
        "MATERIAL" if replaced else "SCHEDULE" if item.get("timing") else "ASSESSMENT"
    )
    fields = {
        k: item[k]
        for k in ("action", "assessment", "scope", "target", "exam", "qualifiers")
        if k in item
    }
    if "timing" in item:
        fields.update(
            timingRaw=item["timing"]["raw"], precision=item["timing"]["precision"]
        )
    return dict(
        kind=kind,
        value=item["evidence"][0]["quote"],
        evidenceIds=refs,
        confidence=None,
        **fields,
    )


def target_evidence(f, target, candidates, *, superseded):
    """Assess the cited subject, independently of coverage, appointments and tasks."""
    if superseded:
        return "UNKNOWN", "原文已更正，历史核实意见仅对应当时版本"
    if f.status == "STALE":
        return "UNKNOWN", "原核查已失效，请查看最新版本"
    if any(len(c.linked_targets()) > 1 for c in candidates):
        return "AMBIGUOUS", "签发版本关联了多个同名目标，请核对目标标识和原句"
    if not target:
        return "UNKNOWN", "尚未唯一关联档案目标，请核实原文与目标"
    outcome = f.basis.get("assessment")
    if outcome in ("conflict", "uncertain"):
        return "AMBIGUOUS", "本轮评价有分歧，请核对原目标与引文"
    if outcome:
        return "UNKNOWN", f"尚无充分依据确认对{target.label}的有效评价"
    selected = set(f.basis.get("facts", ()))
    if not selected or selected != {c.identity for c in candidates}:
        return "UNKNOWN", "请对照原文独立核实目标"
    # A discussion does not replace the original. A formal replacement
    # supersedes only the version it actually cites.
    replaced = {c.version.parent_id for c in candidates if c.confirmed_change(target)}
    current = [
        c
        for c in candidates
        if c.version.id not in replaced and c.version.conclusion != "DISCUSSION"
    ]
    if not current or any(
        not c.version.signed_at
        or c.doc.status != "VERIFIED"
        or c.linked_targets() != [target.id]
        or c.fact["action"] not in ("recommend", "replace")
        or not c.cites_target(target, c.fact)
        or not c.proposed_period(c.fact, target)
        for c in current
    ):
        return "UNKNOWN", f"请核实引文中的复查建议是否明确对应{target.label}"
    return "MATCH", f"原文中的复查建议明确对应{target.label}"


def detail(ctx, q, key):
    f = get(ctx.db, Finding, key)
    ctx.patient(f.patient_id)
    s = Scope(ctx, f.patient_id)
    versions = {
        v.id: v
        for v in rows(
            ctx.db, ReportVersion, ReportVersion.id.in_(f.basis["versionIds"])
        )
    }
    reports = [
        report_view(s, s.documents[v.report_id], version=v) for v in versions.values()
    ]
    # Corrections retire pending findings. Completed decisions retain their
    # historical status, so check their source versions as a group.
    superseded = f.status not in ("PENDING_REVIEW", "STALE") and ctx.db.scalar(
        select(
            select(ReportVersion.id)
            .where(ReportVersion.previous_version_id.in_(versions))
            .exists()
        )
    )
    evidence = {}
    extractions = []
    changes = []
    candidates = []
    suggestion = None
    stmt = (
        select(Result, Job)
        .join(Job, Job.id == Result.job_id)
        .join(Support, Support.result_id == Result.id)
        .where(Support.finding_id == key)
    )
    for result, j in ctx.db.execute(stmt):
        current = versions[j.version_ids[-1]]
        facts = []
        output = result.validated["result"]
        selected = set(f.basis.get("facts", []))
        for fact in [
            *output["candidates"],
            *output.get("recommendations", []),
            *(dict(w, action="withdraw") for w in output.get("withdrawals", [])),
        ]:
            if selected and digest([current.id, fact]) not in selected:
                continue
            candidate = Candidate(
                j, result, s.documents[current.report_id], current, fact, s.targets
            )
            if selected and output["kind"] == "schedule":
                candidates.append(candidate)
            facts.append(extract_fact(fact, j, result, versions, f, evidence))
            if (
                f.status == "PENDING_REVIEW"
                and f.kind == "MISSING"
                and f.target_id in s.targets
                and current.id == f.basis.get("source")
                and fact.get("action") in ("recommend", "replace")
                and fact["target"] == s.targets[f.target_id].label
                and f.basis.get("proposed")
                and f.basis["proposed"] == period(fact["timing"])
            ):
                suggestion = {
                    "targetLabel": fact["target"],
                    "exam": fact["exam"],
                    "period": f.basis["proposed"],
                    "sourceVersionId": current.id,
                }
            if (
                fact.get("action") in ("replace", "discussion")
                and fact.get("timing")
                and period(fact["timing"])
            ):
                changes.append(
                    {
                        "proposed": period(fact["timing"]),
                        "confirmed": candidate.confirmed_change(
                            s.targets.get(f.target_id)
                        ),
                        "sourceVersionId": current.id,
                    }
                )
            if fact.get("next"):
                facts.append(
                    extract_fact(fact["next"], j, result, versions, f, evidence)
                )
            if fact.get("replaces"):
                facts.append(
                    extract_fact(
                        {"evidence": [fact["replaces"]]},
                        j,
                        result,
                        versions,
                        f,
                        evidence,
                        replaced=True,
                    )
                )
        source = {
            "fixture": "仅为测试候选",
            "sglang": "SGLang 协议提取候选",
            "contract": "HTTP 契约候选",
        }.get(
            j.metadata_snapshot.get("protocol", j.metadata_snapshot["provider"]),
            "历史候选",
        )
        warnings = [source + "，请核对原文、目标定位及医学含义。"]
        if f.basis.get("assessment") == "unsupported":
            warnings.append("引文不能充分支持指定目标的评价，请直接核实或要求补证。")
        if not output["candidates"] and output["kind"] == "evaluation":
            warnings.append("未提取到本轮目标评价，需核对原文。")
        extractions.append(
            {
                "documentId": current.report_id,
                "versionId": current.id,
                "facts": facts,
                "warnings": warnings,
            }
        )
    if ctx.operation == "evidence":
        return list(evidence.values())
    rec = (
        get(ctx.db, Recommendation, f.recommendation_id)
        if f.recommendation_id
        else None
    )
    r = s.rounds.get(f.round_id)
    match_status, reason = target_evidence(
        f, s.targets.get(f.target_id), candidates, superseded=superseded
    )
    ledger_info = None
    if f.basis.get("ledgerId"):
        ledger = get(ctx.db, Ledger, f.basis["ledgerId"])
        ledger_info = dict(
            **ledger.fields("source start end verified_by"),
            verifiedAt=ledger.created_at.isoformat(),
            verifier=s.name(ledger.verified_by),
        )
    return dict(
        **view(s, f),
        ledgerInfo=ledger_info,
        appointments=f.basis.get("appointmentFacts", [])
        if "appointment.read" in ctx.grants
        else [],
        reports=reports,
        planSuggestion=suggestion,
        extractions=extractions,
        evidence=list(evidence.values()),
        changes=changes,
        assessment={
            "targetId": f.target_id,
            "match": match_status,
            "reason": reason,
        },
        round=round_view(s, r) if r else None,
        recommendation=recommendation(s, rec) if rec else None,
        correction=bool(f.basis.get("decision")),
        coverage=f.basis.get("coverage", False),
        ledger=f.basis.get("ledger", "UNAVAILABLE"),
    )


def respond(ctx, b, key):
    f = get(ctx.db, Finding, key)
    ctx.patient(f.patient_id)
    current(f, b)
    require(f.status == "PENDING_REVIEW", "该事项已处理")
    require(not f.basis.get("decision"), "请使用结案更正复核，明确确认公开结论")
    finding(ctx, key, b["expectedVersion"])
    comment = b.get("reason") or b.get("comment")
    op = ctx.operation
    rec = (
        get(ctx.db, Recommendation, f.recommendation_id)
        if f.recommendation_id
        else None
    )
    before = {
        "basis": f.basis,
        "period": rec.period if rec else None,
        "issueVersion": f.version,
    }
    if op == "correctRecommendation":
        valid(rec and rec.status == "PENDING_REVIEW")
        bounds(b["period"])
        ctx.change(rec, period=b["period"])
        ctx.change(f, note=comment)
        before["corrected"] = b["period"]
    elif op == "dismiss":
        ctx.change(f, status="DISMISSED", note=comment)
        if rec:
            ctx.change(rec, status="DISMISSED")
    else:
        valid(f.kind in ("DATA_GAP", "PLAN_CHANGE"))
        ctx.change(f, status="CONFIRMED", note=comment)
    ctx.add(
        Decision,
        doctor_id=ctx.actor,
        patient_id=f.patient_id,
        round_id=f.round_id,
        decision=op.upper(),
        comment=comment,
        evidence_ids=f.basis["versionIds"],
        snapshot=dict(**before, finding=f.id),
    )
    return f.ref()


handlers = {
    "auditSummary": summary,
    "findings": findings,
    "finding": detail,
    "evidence": detail,
    "confirm": respond,
    "dismiss": respond,
    "correctRecommendation": respond,
}
