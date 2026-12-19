"""Candidate sets are immutable. Recompute open issues from authorized business facts only."""

from collections import defaultdict

from sqlalchemy import select

from backend.models.clinical import (
    Decision,
    Examination,
    Plan,
    Recommendation,
    Report,
    ReportVersion,
    Round,
    Target,
)
from backend.models.execution import Appointment, Ledger, Task
from backend.models.identity import Patient
from backend.models.work import Finding, Job, Result, Support
from inference.contract import FORMATS

from .assessment import reconcile_evaluations
from .core import LIVE, digest, insert, modify, rows
from .facts import Candidate, exam_key
from .query import bounds


class Chart:
    def __init__(self, db, pid):
        self.db = db
        self.pid = pid
        self.targets = {t.id: t for t in rows(db, Target, Target.patient_id == pid)}
        self.rounds = {r.id: r for r in rows(db, Round, Round.patient_id == pid)}
        self.plans = rows(db, Plan, Plan.round_id.in_(self.rounds))
        self.tasks = {
            t.round_id: t
            for t in rows(db, Task, Task.patient_id == pid, Task.status.in_(LIVE))
        }
        self.ledger = {}
        for l in rows(db, Ledger, Ledger.target_id.in_(self.targets)):
            self.ledger.setdefault(l.target_id, l)
        self.appointments = rows(
            db,
            Appointment,
            Appointment.patient_id == pid,
            Appointment.status == "BOOKED",
        )
        self.reports = {d.id: d for d in rows(db, Report, Report.patient_id == pid)}
        versions = {}
        for v in rows(db, ReportVersion, ReportVersion.report_id.in_(self.reports)):
            versions.setdefault(v.report_id, v)
        self.current = {v.id: v for v in versions.values()}
        self.issues = rows(db, Finding, Finding.patient_id == pid)
        self.automatic = {
            i.recommendation_id for i in self.issues if i.recommendation_id
        }
        self.proposals = defaultdict(list)
        for rec in rows(db, Recommendation, Recommendation.round_id.in_(self.rounds)):
            self.proposals[rec.round_id].append(rec)
        self.supervisor = db.get(Patient, pid).doctor_id
        self.confirmed = {}
        approved = set()
        self.comparisons = {}
        for choice in rows(
            db,
            Decision,
            Decision.patient_id == pid,
            Decision.decision == "SET_COMPARISON",
        ):
            self.comparisons.setdefault(choice.round_id, choice.snapshot["reference"])
        self.exams = {
            e.id: e for e in rows(db, Examination, Examination.patient_id == pid)
        }
        for choice in rows(
            db,
            Decision,
            Decision.patient_id == pid,
            Decision.decision == "CONFIRM_PLAN",
        ):
            approved.add(choice.round_id)
            for fact in choice.snapshot.get("candidate", {}).get("facts", []):
                self.confirmed.setdefault(fact, self.rounds[choice.round_id])
        # Only the exact schedule sources that supported an older decision retire.
        # A comparison report can carry a formal amendment without being the plan's anchor.
        self.retired = set()
        for choice in rows(
            db,
            Decision,
            Decision.patient_id == pid,
            Decision.decision == "CONFIRM_COMPLETE",
        ):
            target = self.rounds[choice.round_id].target_id
            for quote in choice.snapshot.get("quotes", []):
                self.retired.add((target, quote["versionId"]))
        for p in self.plans:
            r = self.rounds[p.round_id]
            if r.id in approved and r.status != "OPEN" and p.source_version_id:
                vid = p.source_version_id
                while vid in self.current:
                    self.retired.add((r.target_id, vid))
                    vid = self.current[vid].parent_id
        self.kept = set()

    def business(self, target):
        # Recompute under the patient lock immediately before a doctor acts.
        active = {
            r.id
            for r in self.rounds.values()
            if r.target_id == target and r.status == "OPEN"
        }
        coverage = self.ledger.get(target)
        return digest(
            [
                self.supervisor,
                coverage.id if coverage else None,
                [
                    p.ref()
                    for p in self.plans
                    if p.round_id in active and p.status == "ACTIVE"
                ],
                [t.ref() for t in self.tasks.values() if t.round_id in active],
                [a.ref() for a in self.appointments if a.target_id == target],
                sorted(v.id for v in self.current.values() if target in v.target_ids),
            ]
        )

    def candidates(self):
        seen = set()
        stmt = (
            select(Job, Result)
            .join(Result)
            .where(
                Job.patient_id == self.pid,
                Job.status != "CANCELLED",
                Job.metadata_snapshot["contract"].as_string().in_(tuple(FORMATS)),
            )
            .order_by(Job.created_at.desc())
        )
        for j, result in self.db.execute(stmt):
            ids = j.version_ids
            if any(i not in self.current for i in ids):
                continue
            key = (ids[-1], j.round_id, j.target_id)
            if key in seen:
                continue
            v = self.current[ids[-1]]
            d = self.reports[v.report_id]
            if j.payload["kind"] != "schedule":
                from .comparison import before

                reference = self.current.get(self.comparisons.get(j.round_id))
                expected = [v.parent_id, v.id] if v.parent_id else [v.id]
                if reference:
                    exam = self.exams[self.reports[reference.report_id].examination_id]
                    if before(reference, exam, self.exams[d.examination_id].exam_date):
                        expected.insert(0, reference.id)
                if ids != expected:
                    continue
            seen.add(key)
            if d.status != "VERIFIED":
                continue
            facts = result.validated["result"]["candidates"]
            if not facts and d.kind == "RECHECK":
                facts = [{"assessment": "not_mentioned", "evidence": []}]
            if not facts and d.kind == "SUPPLEMENT":
                # The supplement may only add or withdraw a recommendation.
                facts = [{}]
            for fact in facts:
                yield Candidate(j, result, d, v, fact, self.targets)

    def issue(
        self,
        group,
        kind,
        summary,
        action,
        candidates,
        *,
        target=None,
        r=None,
        rec=None,
        **details,
    ):
        signature = digest([self.pid, group, kind])
        if signature in self.kept:
            return
        self.kept.add(signature)
        ids = list(
            dict.fromkeys(
                [
                    *(i for c in candidates for i in c.job.version_ids),
                    *details.pop("additional", []),
                ]
            )
        )
        basis = dict(versionIds=ids, **details)
        old = next((f for f in self.issues if f.signature == signature), None)
        if (
            old
            and old.status in ("DISMISSED", "CONFIRMED")
            and set(ids) <= set(old.basis["versionIds"])
        ):
            return
        data = {
            "job_id": candidates[-1].job.id,
            "round_id": r.id if r else None,
            "target_id": target,
            "recommendation_id": rec.id if rec else None,
            "summary": summary,
            "action": action,
            "basis": basis,
        }
        if old and old.status == "PENDING_REVIEW":
            if all(getattr(old, k) == v for k, v in data.items()):
                return
            # Approvals carry the recommendation version. A second source can
            # change the supporting quotes without changing the proposed date.
            if rec and rec.id == old.recommendation_id:
                modify(rec)
            modify(old, status="STALE", note="核对事实或证据已更新")
            self.db.flush()
        item = insert(
            self.db,
            Finding,
            patient_id=self.pid,
            signature=signature,
            kind=kind,
            **data,
        )
        for result_id in {c.result.id for c in candidates}:
            insert(self.db, Support, finding_id=item.id, result_id=result_id)

    def schedules(self, group, cs):
        ordered = sorted(
            cs,
            key=lambda c: (
                c.doc.kind == "CONSULT",
                c.version.signed_at or c.version.created_at,
                c.result.id,
            ),
        )
        original = [
            c
            for c in ordered
            if c.doc.kind == "ORIGINAL" and c.fact["action"] == "recommend"
        ]
        item = self.targets.get(group)
        formal = [c for c in ordered if c.confirmed_change(item)]
        if (
            not original
            and not formal
            and all(
                c.fact["action"] == "discussion"
                or (c.doc.kind == "CONSULT" and c.version.conclusion == "DISCUSSION")
                for c in cs
            )
        ):
            return
        candidate = (formal or original or ordered)[-1]
        target = group if group in self.targets else None
        r = next(
            (
                row
                for row in self.rounds.values()
                if row.target_id == target and row.status == "OPEN"
            ),
            None,
        )
        plan = next(
            (
                p
                for p in self.plans
                if r and p.round_id == r.id and p.status == "ACTIVE"
            ),
            None,
        )
        task = self.tasks.get(r.id) if r else None
        proposed = candidate.proposed_period(candidate.fact, item)
        decided = bool(r and all(self.confirmed.get(c.identity) == r for c in cs))
        if decided and task:
            return
        coverage = self.ledger.get(target)
        known = False
        matches = []
        if proposed:
            start, end = bounds(proposed)
            known = bool(
                coverage
                and coverage.status == "AVAILABLE"
                and coverage.start <= start <= end <= coverage.end
            )
            matches = [
                a
                for a in self.appointments
                if a.target_id == target
                and exam_key(a.exam) == exam_key(candidate.fact["exam"])
                and (not a.round_id or (r and a.round_id == r.id))
                and start <= a.date <= end
            ]
            linked = [a for a in matches if a.round_id]
            if linked:
                matches = linked
        parents = {c.version.id for c in original}
        confirmed = {c.version.id for c in formal}
        unresolved = sorted(
            v.id
            for v in self.current.values()
            if v.parent_id in parents
            and self.reports[v.report_id].kind == "CONSULT"
            and v.conclusion == "CONFIRMED"
            and v.id not in confirmed
            and (not v.target_ids or target in v.target_ids)
        )

        def create(kind, title, advice):
            self.issue(
                group,
                kind,
                title,
                advice,
                ordered,
                target=target,
                r=r,
                coverage=known,
                ledger=coverage.status if coverage else "UNAVAILABLE",
                ledgerId=coverage.id if coverage else None,
                plan=plan.id if plan else None,
                task=task.id if task else None,
                responsible=task.owner_id if task else None,
                appointments=[a.id for a in matches],
                additional=unresolved,
                appointmentFacts=[
                    a.fields("id version date slot hospital exam") for a in matches
                ],
                proposed=proposed,
                source=candidate.version.id,
                facts=sorted(c.identity for c in ordered),
                business=self.business(target),
            )

        if any(not c.version.signed_at for c in ordered):
            create(
                "DATA_GAP",
                "原件签发信息待核实",
                "缺少已核实的签发时间，不能据此判定漏登",
            )
            return
        if unresolved:
            create(
                "DATA_GAP", "正式会诊内容待核实", "尚缺有效变更候选，请直接核对会诊原文"
            )
            return
        if (
            not item
            or not proposed
            or not (original or formal)
            or any(
                c.fact["action"] in ("conflict", "uncertain")
                for c in ordered
                if c.version.conclusion != "DISCUSSION"
            )
        ):
            create(
                "DATA_GAP",
                "建议或目标关联待核实",
                "核实原文、目标与时间，不能据此判定漏登",
            )
            return
        superseded = {c.version.parent_id for c in formal}
        effective = formal + [c for c in original if c.version.id not in superseded]
        if any(not c.cites_target(item, c.fact) for c in effective):
            create("DATA_GAP", "候选目标与引文待核实", "请核实当前原句与目标的对应关系")
            return
        if any(
            c.fact["qualifiers"]
            or len(c.fact["exam"]) > 80
            or c.fact["exam"] == "未说明"
            for c in effective
        ):
            create("DATA_GAP", "复查条件或项目待核实", "核实生效条件和检查项目后再办理")
            return
        if (
            any(not c.proposed_period(c.fact, item) for c in effective)
            or len(
                {
                    (digest(c.proposed_period(c.fact, item)), exam_key(c.fact["exam"]))
                    for c in effective
                }
            )
            > 1
        ):
            create("DATA_GAP", "多条建议存在冲突", "请核实正式依据")
            return
        if (
            plan
            and not decided
            and (
                plan.period != proposed
                or exam_key(plan.exam) != exam_key(candidate.fact["exam"])
            )
        ):
            create("PLAN_CHANGE", "正式依据与本轮计划需核实", "医疗计划须医生明确调整")
        if task:
            return
        if not known or len(matches) > 1:
            create(
                "DATA_GAP",
                "预约冲突待核实" if len(matches) > 1 else "执行台账覆盖待核实",
                "请核实来源、时间和预约关系",
            )
            return
        create(
            "MISSING",
            "疑似漏登 · "
            + candidate.fact["timing"]["raw"]
            + " "
            + candidate.fact["exam"],
            "覆盖范围内未发现本轮有效任务，请核实并登记",
        )

    def run(self):
        schedules = defaultdict(list)
        evaluation = defaultdict(list)
        for c in self.candidates():
            if c.job.payload["kind"] == "schedule":
                resolved = self.confirmed.get(c.identity)
                # Only consider links on this signed version. Other labels in
                # the patient's history cannot establish the identity of a lesion.
                links = [
                    tid
                    for tid in c.version.target_ids
                    if tid in self.targets
                    and self.targets[tid].label == c.fact["target"]
                ]
                target = (
                    resolved.target_id
                    if resolved
                    else links[0]
                    if len(links) == 1
                    else None
                )
                if (target, c.version.id) in self.retired or (
                    resolved and resolved.status != "OPEN"
                ):
                    continue
                group = target or digest([c.doc.id, c.fact["target"], c.fact["exam"]])
                schedules[group].append(c)
            elif c.job.round_id in self.rounds:
                evaluation[c.job.round_id].append(c)
        for group, cs in schedules.items():
            self.schedules(group, cs)
        for rid, cs in evaluation.items():
            reconcile_evaluations(self, self.rounds[rid], cs)
        for item in self.issues:
            if (
                item.job_id
                and item.status == "PENDING_REVIEW"
                and item.signature not in self.kept
            ):
                modify(item, status="RESOLVED", note="重新核对后问题已消退")
                if item.recommendation_id:
                    for rec in self.proposals[item.round_id]:
                        if (
                            rec.id == item.recommendation_id
                            and rec.status == "PENDING_REVIEW"
                        ):
                            modify(rec, status="STALE")


def reconcile(db, job):
    Chart(db, job.patient_id).run()
