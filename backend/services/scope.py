"""Build related sets once per authorized cohort. No per-row ORM lookups."""

from collections import defaultdict
from functools import cached_property

from sqlalchemy import select

from backend.errors import allow
from backend.models.clinical import (
    Case,
    CaseVersion,
    Decision,
    Examination,
    File,
    Link,
    Plan,
    Publication,
    Receipt,
    Report,
    ReportVersion,
    Round,
    Target,
)
from backend.models.execution import (
    Activity,
    Appointment,
    Handover,
    Ledger,
    Reschedule,
    Task,
)
from backend.models.identity import Account, Department, Patient

from .core import ACTIVE, rows
from .material_lineage import active_materials, report_rounds


def by_id(items):
    return {item.id: item for item in items}


def grouped(items, field):
    result = defaultdict(list)
    for item in items:
        result[getattr(item, field)].append(item)
    return result


def current_case_publication():
    """A published case must explicitly release its current revision."""
    newest = (
        select(CaseVersion.id)
        .where(CaseVersion.case_id == Publication.case_id)
        .order_by(CaseVersion.version.desc())
        .limit(1)
        .scalar_subquery()
    )
    return (Publication.status == "PUBLISHED") & (Publication.case_version_id == newest)


def patient_filter(ctx):
    if ctx.role == "DOCTOR":
        return (Patient.doctor_id == ctx.actor) & (Patient.department_id == ctx.dept)
    if ctx.role == "NURSE":
        return (Patient.department_id == ctx.dept) & Patient.id.in_(
            select(Task.patient_id).where(
                Task.owner_id == ctx.actor, Task.status.in_(ACTIVE)
            )
        )
    if ctx.role == "PATIENT":
        return Patient.id == ctx.bound
    return False


class Scope:
    def __init__(self, ctx, patient_id=None):
        self.ctx = ctx
        self.db = ctx.db
        self.role = ctx.role
        self.grants = ctx.grants
        self.patients = by_id(
            rows(
                self.db,
                Patient,
                patient_filter(ctx),
                Patient.id == patient_id if patient_id else True,
            )
        )
        self.ids = list(self.patients)

    @cached_property
    def names(self):
        return dict(
            self.db.execute(
                select(Account.id, Account.name).where(
                    Account.department_id.in_(
                        {p.department_id for p in self.patients.values()}
                    )
                )
            ).all()
        )

    def name(self, key):
        return self.names.get(key, "已转科人员") if key else None

    @cached_property
    def departments(self):
        return dict(self.db.execute(select(Department.id, Department.name)).all())

    @cached_property
    def rounds(self):
        # Publication and binding alone cannot restore a revoked section grant.
        if "followup.read" not in self.grants:
            return {}
        terms = [Round.patient_id.in_(self.ids)]
        if self.role == "PATIENT":
            terms.append(
                Round.id.in_(
                    select(Publication.round_id).where(
                        Publication.status == "PUBLISHED"
                    )
                )
            )
        if self.role == "NURSE":
            terms.append(
                Round.id.in_(
                    select(Task.round_id).where(
                        Task.owner_id == self.ctx.actor, Task.status.in_(ACTIVE)
                    )
                )
            )
        return by_id(rows(self.db, Round, *terms))

    @cached_property
    def comparisons(self):
        current = {}
        for choice in rows(
            self.db,
            Decision,
            Decision.round_id.in_(self.rounds),
            Decision.decision == "SET_COMPARISON",
        ):
            current.setdefault(choice.round_id, choice.snapshot["reference"])
        return current

    @cached_property
    def targets(self):
        return by_id(
            rows(
                self.db,
                Target,
                Target.patient_id.in_(self.ids),
                Target.id.in_({r.target_id for r in self.rounds.values()})
                if self.role != "DOCTOR"
                else True,
            )
        )

    @cached_property
    def ledger(self):
        if self.role != "DOCTOR":
            return {}
        return grouped(
            rows(self.db, Ledger, Ledger.target_id.in_(self.targets)), "target_id"
        )

    @cached_property
    def plans(self):
        return grouped(rows(self.db, Plan, Plan.round_id.in_(self.rounds)), "round_id")

    @cached_property
    def tasks(self):
        return by_id(rows(self.db, Task, Task.round_id.in_(self.rounds)))

    @cached_property
    def task_for(self):
        return {t.round_id: t for t in reversed(list(self.tasks.values()))}

    @cached_property
    def activities(self):
        return grouped(
            rows(self.db, Activity, Activity.task_id.in_(self.tasks)), "task_id"
        )

    @cached_property
    def changes(self):
        return grouped(
            rows(self.db, Reschedule, Reschedule.task_id.in_(self.tasks)), "task_id"
        )

    @cached_property
    def handovers(self):
        return {
            h.task_id: h
            for h in rows(
                self.db,
                Handover,
                Handover.task_id.in_(self.tasks),
                Handover.status == "PENDING",
            )
        }

    @cached_property
    def checked_bookings(self):
        return set(
            self.db.scalars(
                select(Decision.round_id).where(
                    Decision.round_id.in_(self.rounds),
                    Decision.decision == "REVIEW_BOOKING",
                )
            )
        )

    @cached_property
    def case_rounds(self):
        result = {}
        for r in self.rounds.values():
            if r.case_id:
                result.setdefault(r.case_id, r)
        return result

    @cached_property
    def appointments(self):
        if "appointment.read" not in self.grants:
            return {}
        return by_id(
            rows(
                self.db,
                Appointment,
                Appointment.patient_id.in_(self.ids),
                Appointment.round_id.in_(self.rounds)
                if self.role != "DOCTOR"
                else True,
            )
        )

    @cached_property
    def bookings(self):
        return grouped(self.appointments.values(), "round_id")

    @cached_property
    def pubs(self):
        return rows(
            self.db,
            Publication,
            Publication.patient_id.in_(self.ids),
            Publication.status == "PUBLISHED" if self.role != "DOCTOR" else True,
        )

    @cached_property
    def receipts(self):
        return {
            i.publication_id: i
            for i in rows(
                self.db, Receipt, Receipt.publication_id.in_([p.id for p in self.pubs])
            )
        }

    @cached_property
    def round_pubs(self):
        return grouped((p for p in self.pubs if p.round_id), "round_id")

    @cached_property
    def case_pubs(self):
        return {p.case_version_id: p for p in self.pubs if p.case_id}

    @cached_property
    def cases(self):
        if "caseSheet.read" not in self.grants:
            return {}
        visible = Case.status != "VOIDED"
        if self.role != "DOCTOR":
            # The older draft can have a publication even when the newest has none.
            visible = (Case.status == "PUBLISHED") & select(Publication.id).where(
                Publication.case_id == Case.id,
                Publication.patient_id == Case.patient_id,
                current_case_publication(),
            ).exists()
        return by_id(
            rows(
                self.db,
                Case,
                Case.patient_id.in_(self.ids),
                visible,
                Case.id.in_({r.case_id for r in self.rounds.values()})
                if self.role == "NURSE"
                else True,
            )
        )

    @cached_property
    def case_versions(self):
        return grouped(
            rows(self.db, CaseVersion, CaseVersion.case_id.in_(self.cases)), "case_id"
        )

    @cached_property
    def exams(self):
        return by_id(rows(self.db, Examination, Examination.patient_id.in_(self.ids)))

    @cached_property
    def links(self):
        return grouped(
            rows(self.db, Link, Link.round_id.in_(self.rounds)), "report_version_id"
        )

    @cached_property
    def documents(self):
        if "report.read" not in self.grants:
            return {}
        return by_id(rows(self.db, Report, Report.patient_id.in_(self.ids)))

    @cached_property
    def versions(self):
        return self.versions_for(self.documents)

    def versions_for(self, documents):
        return grouped(
            rows(self.db, ReportVersion, ReportVersion.report_id.in_(documents)),
            "report_id",
        )

    @cached_property
    def material_receipts(self):
        # A patient can know that this published round has materials without
        # gaining access to the internal documents, their IDs, or other rounds.
        grouped_docs = defaultdict(list)
        for d in self.documents.values():
            for rid in report_rounds(self, d):
                if rid in self.rounds and self.rounds[rid].patient_id == d.patient_id:
                    grouped_docs[rid].append(d)
        receipts = {}
        for rid, docs in grouped_docs.items():
            active, _ = active_materials(self, docs)
            if active:
                checked = all(d.status == "VERIFIED" for d in active.values())
                receipts[rid] = "VERIFIED" if checked else "PENDING_CHECK"
        return receipts

    @cached_property
    def reports(self):
        if self.role == "DOCTOR":
            return self.documents
        visible = {}
        published = {
            v
            for versions in self.case_versions.values()
            for v in versions[0].data["reportVersionIds"]
        }
        for d in self.documents.values():
            v = self.versions[d.id][0]
            if self.role == "PATIENT":
                if v.id in published or (
                    d.round_id in self.rounds
                    and d.author_id == self.ctx.actor
                    and not v.previous_version_id
                ):
                    visible[d.id] = d
            elif self.role == "NURSE" and (
                d.round_id in self.rounds or v.id in self.links
            ):
                visible[d.id] = d
        return visible

    @cached_property
    def files(self):
        return by_id(
            rows(
                self.db,
                File,
                (File.report_id.in_(self.reports)) | (File.case_id.in_(self.cases)),
            )
        )

    def ensure_visible(self, items, key):
        allow(key in items)
        return items[key]

    def patient_ref(self, pid):
        p = self.patients[pid]
        return dict(
            **p.fields("id name number sex age department_id"),
            departmentName=self.departments[p.department_id],
            doctorId=p.doctor_id or "pending",
            doctorName=self.name(p.doctor_id) or "科室协调中",
        )

    @cached_property
    def targets_by_patient(self):
        return grouped(self.targets.values(), "patient_id")

    @cached_property
    def tasks_by_patient(self):
        return grouped(self.tasks.values(), "patient_id")

    def patient_view(self, p):
        states = [
            self.ledger[t.id][0].status if t.id in self.ledger else "UNAVAILABLE"
            for t in self.targets_by_patient[p.id]
        ]
        status = (
            states[0]
            if len(set(states)) == 1
            else "PARTIAL"
            if states
            else "UNAVAILABLE"
        )
        names = {
            self.name(t.owner_id)
            for t in self.tasks_by_patient[p.id]
            if t.owner_id and t.status in ACTIVE
        }
        data = {**p.view("phone allergies notes"), **self.patient_ref(p.id)}
        if self.role == "PATIENT":
            data.update(notes="", allergies="")
            names = set()
        return dict(
            **data,
            ledger=status,
            coverage=status == "AVAILABLE",
            nurseNames=sorted(names),
        )

    def target_view(self, t):
        data = t.view("patient_id label identifier description")
        if self.role == "PATIENT":
            data["description"] = ""
        return data
