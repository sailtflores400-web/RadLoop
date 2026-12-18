from datetime import date

from backend.errors import allow, current, valid
from backend.models.base import uid
from backend.models.clinical import Target
from backend.models.execution import Ledger
from backend.models.identity import Patient

from .core import eligible, get
from .query import match, page
from .responsibility import interval
from .scope import Scope


def create(ctx, b, key):
    allow(eligible(ctx.db, ctx.user, "DOCTOR", ctx.dept))
    p = ctx.add(Patient, department_id=ctx.dept, doctor_id=ctx.actor, **b)
    interval(ctx, p.id, "DOCTOR", ctx.actor, "建档")
    ctx.proof["patient"] = p.id
    return p.ref()


def patients(ctx, q, key):
    scope = Scope(ctx, key or None)
    if key:
        return scope.patient_view(scope.ensure_visible(scope.patients, key))
    out = []
    for p in scope.patients.values():
        data = scope.patient_view(p)
        if match(
            q,
            p.name,
            p.number,
            p.phone,
            kind=p.sex,
            status=data["ledger"],
            departmentId=p.department_id,
        ):
            out.append(data)
    return page(q, out)


def new_target(ctx, pid, label, description=""):
    return ctx.add(
        Target,
        patient_id=pid,
        identifier="T-" + uid()[:12],
        label=label,
        description=description,
    )


def create_target(ctx, b, key):
    p = ctx.patient(b["patientId"])
    return new_target(ctx, p.id, b["label"], b["description"]).ref()


def targets(ctx, q, key):
    s = Scope(ctx, q.get("patientId"))
    return page(
        q,
        [
            s.target_view(t)
            for t in s.targets.values()
            if match(q, t.label, t.description, t.identifier)
        ],
    )


def ledger(ctx, b, key):
    t = get(ctx.db, Target, key)
    ctx.patient(t.patient_id)
    current(t, b)
    valid(date.fromisoformat(b["start"]) <= date.fromisoformat(b["end"]))
    ctx.add(
        Ledger,
        target_id=t.id,
        start=date.fromisoformat(b["start"]),
        end=date.fromisoformat(b["end"]),
        status=b["status"],
        source=b["source"],
        verified_by=ctx.actor,
    )
    ctx.change(t)
    from .jobs import recheck

    recheck(ctx, t.patient_id)
    return t.ref()


handlers = {
    "createPatient": create,
    "patients": patients,
    "patient": patients,
    "createTarget": create_target,
    "targets": targets,
    "recordLedger": ledger,
}
