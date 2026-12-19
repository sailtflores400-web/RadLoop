"""Create immutable, de-identified requests in the report transaction."""

import re
import unicodedata
from zoneinfo import ZoneInfo

from backend.errors import valid
from backend.models.clinical import Examination, Report, ReportVersion, Round, Target
from backend.models.identity import Patient
from inference.contract import CONTRACT_VERSION

from .comparison import before, selected
from .core import get, one


def latest(db, d):
    return one(db, ReportVersion, ReportVersion.report_id == d.id)


# Reject rather than redact in place. Quote offsets must stay relative to the exact original.
IDENTIFIERS = re.compile(
    r"(?:姓名|病案号|档案号|身份证|手机|电话|住址|联系人|邮箱)\s*[:：]"
    r"|(?<![0-9])(?:1[3-9][0-9]{9}|[0-9]{17}[\dXx])(?![0-9])"
    r"|[\w.%+-]{1,64}@[\w.-]{1,255}\.\w+"
)


def unsafe_text(patient, values):
    # Normalize both sides for comparison only. The signed text keeps its offsets.
    identifiers = tuple(
        unicodedata.normalize("NFKC", token).strip()
        for token in (patient.name, patient.phone, patient.number)
        if token
    )
    for value in values:
        plain = unicodedata.normalize("NFKC", value)
        if any(token and token in plain for token in identifiers):
            return True
        if IDENTIFIERS.search(plain) or IDENTIFIERS.search(re.sub(r"[\s-]", "", plain)):
            return True
    return False


def model_input(db, d, v, r=None, *, cache=None, contract=CONTRACT_VERSION):
    p = get(db, Patient, d.patient_id)
    versions = [v]
    if v.parent_id:
        versions.insert(0, get(db, ReportVersion, v.parent_id))
    if d.kind in ("RECHECK", "SUPPLEMENT"):
        r = r or get(db, Round, d.round_id)
        comparison = cache.comparisons.get(r.id) if cache else selected(db, r.id)
        if comparison:
            prior = get(db, ReportVersion, comparison)
            reference = get(db, Report, prior.report_id)
            examination = get(db, Examination, reference.examination_id)
            day = get(db, Examination, d.examination_id).exam_date
            if (
                reference.patient_id == r.patient_id
                and prior.target_ids == [r.target_id]
                and (
                    cache.versions[reference.id][0] if cache else latest(db, reference)
                ).id
                == comparison
                and before(prior, examination, day)
            ):
                versions.insert(0, prior)
    docs = []
    mapping = {}
    for i, item in enumerate(versions, 1):
        ref = f"d{i}"
        source = get(db, Report, item.report_id)
        exam = get(db, Examination, source.examination_id)
        valid(source.patient_id == d.patient_id)
        day = (
            item.signed_at.astimezone(ZoneInfo("Asia/Shanghai")).date()
            if source.kind == "SUPPLEMENT" and item.signed_at
            else exam.exam_date
        )
        docs.append(
            {
                "ref": ref,
                "version": item.version,
                "date": day.isoformat(),
                "text": item.content,
            }
        )
        mapping[ref] = item.id
    kind = {"RECHECK": "evaluation", "SUPPLEMENT": "addendum"}.get(d.kind, "schedule")
    payload = {"schemaVersion": contract, "documents": docs, "kind": kind}
    target_id = v.target_ids[0] if len(v.target_ids) == 1 else None
    if kind != "schedule":
        r = r or get(db, Round, d.round_id)
        t = cache.targets[r.target_id] if cache else get(db, Target, r.target_id)
        target_id = t.id
        payload["target"] = t.label
    # Never send a known patient identifier, even inside a free-text field.
    unsafe = unsafe_text(p, [doc["text"] for doc in docs] + [payload.get("target", "")])
    return payload, mapping, target_id, unsafe


def fresh(db, j):
    for vid in j.version_ids:
        v = get(db, ReportVersion, vid)
        d = get(db, Report, v.report_id)
        if (
            d.status == "STALE"
            or d.patient_id != j.patient_id
            or latest(db, d).id != v.id
        ):
            return False
    r = get(db, Round, j.round_id) if j.round_id else None
    payload, mapping, target, unsafe = model_input(
        db, d, v, r, contract=j.metadata_snapshot["contract"]
    )
    return not unsafe and (payload, mapping, target) == (
        j.payload,
        j.mapping,
        j.target_id,
    )
