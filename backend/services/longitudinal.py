"""Read-only links between an exact plan source, its target and the other rounds."""

from backend.models.base import value
from backend.models.execution import Responsibility

from .core import rows


def nurse_history(s, task):
    """Staff with responsibility-history access see this task's actual intervals."""
    if s.role == "PATIENT" or "patient.read" not in s.grants:
        return []
    periods = rows(
        s.db,
        Responsibility,
        Responsibility.patient_id == task.patient_id,
        Responsibility.task_id == task.id,
        Responsibility.role == "NURSE",
    )
    previous = None
    events = []
    for current in sorted(periods, key=lambda p: p.valid_from):
        transfer = previous and previous.valid_to == current.valid_from
        events.append(
            {
                "at": value(current.valid_from),
                "title": "交接已接收" if transfer else "护士已签收",
                "actor": s.name(current.user_id),
                "description": f"由{s.name(previous.user_id)}交接，责任已转入"
                if transfer
                else "责任已生效",
            }
        )
        previous = current
    return events


def round_summary(s, r):
    plan = s.plans[r.id][0]
    task = s.task_for.get(r.id)
    target = s.targets[r.target_id]
    return {
        "id": r.id,
        "sequence": r.sequence,
        "status": r.status,
        "resultUnderReview": r.result_under_review,
        "targetId": target.id,
        "label": target.label,
        "identifier": target.identifier,
        "period": plan.period,
        "exam": plan.exam,
        "planStatus": plan.status,
        "taskStatus": task.status if task else None,
        "examinedAt": value(s.exams[task.examination_id].exam_date)
        if task and task.examination_id
        else None,
        "completedAt": value(r.completed_at) if not r.result_under_review else None,
    }


def source_rounds(s, vid):
    # A draft, a superseded plan and an active task are different facts.
    return [
        dict(
            **round_summary(s, r),
            currentSource=s.plans[r.id][0].source_version_id == vid,
        )
        for r in s.rounds.values()
        if any(p.source_version_id == vid for p in s.plans[r.id])
    ]


def related_rounds(s, r):
    same = [
        other
        for other in s.rounds.values()
        if other.patient_id == r.patient_id and other.target_id == r.target_id
    ]
    return [round_summary(s, other) for other in sorted(same, key=lambda x: x.sequence)]


def source_versions(s, ids):
    """Never substitute the latest text for the version a clinician cited."""
    sources = []
    for d in s.reports.values():
        versions = s.versions[d.id]
        for v in versions:
            if v.id in ids:
                sources.append(
                    {
                        "id": v.id,
                        "reportId": d.id,
                        "code": d.code,
                        "kind": d.kind,
                        "version": v.version,
                        "currentVersion": versions[0].version,
                        "status": d.status,
                        "examDate": value(s.exams[d.examination_id].exam_date),
                        "content": v.content,
                    }
                )
    return sources


def review_citations(s, review):
    """Return only byte-for-byte attributable text from authorized records."""
    by_id = {v.id: v for versions in s.versions.values() for v in versions}
    citations = []
    for q in review.snapshot.get("quotes", []):
        v = by_id.get(q["versionId"])
        if not v or v.content[q["start"] : q["end"]] != q["quote"]:
            continue
        citations.append(
            dict(
                versionId=v.id,
                documentId=v.report_id,
                code=s.reports[v.report_id].code,
                version=v.version,
                currentVersion=s.versions[v.report_id][0].version,
                **{k: q[k] for k in ("start", "end", "quote")},
            )
        )
    return citations
