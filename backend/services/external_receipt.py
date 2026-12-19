"""In the isolated exercise, document an actual reply after responsibility has ended."""

from backend.errors import allow, current, require
from backend.models.clinical import Decision, Publication
from backend.models.execution import Appointment

from .auth import isolated
from .core import get, one
from .plans import decision

REPLIES = {
    "CANCELLATION_NOTICE": ("CANCELLED", "外院已回函确认取消"),
    "ATTENDANCE_NOTICE": ("FULFILLED", "外院已确认使用预约"),
    "RETENTION_NOTICE": ("BOOKED", "已核实您自行保留外部预约"),
}


def pending(s, a):
    return (
        s.role == "DOCTOR"
        and isolated()
        and {"followup.plan", "appointment.read"} <= s.grants
        and a.status == "BOOKED"
        and a.round_id in s.rounds
        and s.rounds[a.round_id].status in ("CANCELLED", "COMPLETED")
        and a.round_id not in s.checked_bookings
    )


def record(ctx, b, key):
    allow(isolated(), "未配置正式的外院回执核验流程")
    ctx.can("appointment.read")
    a = get(ctx.db, Appointment, key)
    allow(a.round_id)
    r = ctx.round(a.round_id)
    current(a, b)
    require(
        r.version == b["roundVersion"] and r.status in ("CANCELLED", "COMPLETED"),
        "请核实轮次状态",
    )
    require(
        a.status == "BOOKED"
        and not one(
            ctx.db,
            Decision,
            Decision.round_id == r.id,
            Decision.decision == "REVIEW_BOOKING",
        ),
        "外部回执已核实",
    )
    status, notice = REPLIES[b["receiptType"]]
    before = a.fields("id version date status hospital")
    ctx.change(a, status=status, reason=notice)
    ctx.change(r)
    decision(
        ctx,
        r,
        "REVIEW_BOOKING",
        b["comment"],
        appointment=before,
        source=b["source"],
        receiptType=b["receiptType"],
        outcome=status,
    )
    if one(ctx.db, Publication, Publication.round_id == r.id):
        ctx.to_patient(r.patient_id, notice, "/patient/messages")
    return a.ref()


handlers = {"recordBookingReceipt": record}
