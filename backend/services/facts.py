"""Pure projections of validated facts, exact citations and supported time precision."""

import re
from dataclasses import dataclass, field
from datetime import date

from backend.models.clinical import (
    Report,
    ReportVersion,
    Target,
)
from backend.models.work import Job, Result

from .assessment_text import contains_name, mentions
from .core import digest


def extract_fact(item, job, result, versions, subject, evidence, *, replaced=False):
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
            patientId=subject.patient_id,
            targetId=subject.target_id,
            roundId=subject.round_id,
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


def exam_key(exam):
    return "".join(exam.split())


_NUMERAL = r"[\d〇零一二三四五六七八九十]"
_RANGE = r"\s*[至到~～—–-]\s*"
_LEFT_ENDPOINT = re.compile(rf"\d$|{_NUMERAL}\s*[年月日号]?{_RANGE}$")
_RIGHT_ENDPOINT = re.compile(rf"{_RANGE}(?:{_NUMERAL}|次年|翌年)")
_MONTH_SUFFIX = re.compile(rf"\s*(?:{_NUMERAL}{{1,3}}\s*[日号]|[上中下]旬|初|底|末)")
_BREAK = re.compile(r"[。！？；;\n]")
_QUALIFIED = re.compile(
    r"若|如果|如有|如出现|如[^，,]{1,18}(?:持续|未缓解|加重)|必要时|视.{0,12}而定"
    r"|是否|可考虑|待定|尚未决定|不确定|未形成(?:最后|正式)?(?:决定|意见)"
    r"|撤销|撤回|取消|作废|不(?:再|必|用|需)|(?:不|未|没有)建议|暂无需"
)
_CHANGE = re.compile(r"替代|取代|变更为|改[为至于]|调整[为至]")
_UNCHANGED = re.compile(r"仅讨论|原(?:建议|安排|计划|时间)不变|未形成|(?:未|不)替代")
_PROTOCOL = re.compile(r"(?:低剂量|薄层|增强|平扫|高分辨率|胸部)$")


def exam_present(exam, statement):
    # A bare suffix cannot establish the examination protocol.
    return any(
        not _PROTOCOL.search(statement[: m.start()])
        for m in re.finditer(re.escape(exam), statement)
    )


def period(timing):
    # Only project an absolute date at the precision explicitly present in the
    # original. Relative times, ranges and unrecognised forms stay with the doctor.
    data = timing.get("value") or ""
    raw = re.sub(r"\s+", "", timing["raw"])
    if (
        timing["precision"] == "month"
        and re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])", data)
        and not data.startswith("0000")
    ):
        year, month = data.split("-")
        if raw in (data, f"{year}年{month}月", f"{year}年{int(month)}月"):
            return {"precision": "MONTH", "month": data}
    if timing["precision"] == "day" and re.fullmatch(r"\d{4}-\d{2}-\d{2}", data):
        try:
            day = date.fromisoformat(data)
        except ValueError:
            return None
        parts = re.fullmatch(r"(\d{4})年(\d{1,2})月(\d{1,2})日", raw)
        if raw == data or (
            parts and tuple(map(int, parts.groups())) == (day.year, day.month, day.day)
        ):
            return {"precision": "DAY", "date": data}
    return None


@dataclass
class Candidate:
    job: Job
    result: Result
    doc: Report
    version: ReportVersion
    fact: dict
    targets: dict[str, Target] = field(default_factory=dict)

    @property
    def identity(self):
        return digest([self.version.id, self.fact])

    def current_quotes(self, fact):
        return [
            q["quote"]
            for q in fact["evidence"]
            if self.job.mapping[q["ref"]] == self.version.id
        ]

    def linked_targets(self):
        """A candidate name can only narrow the links on its signed version."""
        return [
            tid
            for tid in self.version.target_ids
            if tid in self.targets
            and self.targets[tid].label == self.fact.get("target")
        ]

    @property
    def labels(self):
        return {t.label for t in self.targets.values()}

    def names_target(self, target, citation):
        return self.job.mapping[citation["ref"]] == self.version.id and mentions(
            target,
            self.version.content,
            citation["start"],
            citation["end"],
            peers=self.labels,
        )

    def cites_target(self, target, fact):
        return fact.get("target") == target.label and any(
            self.names_target(target, q) for q in fact["evidence"]
        )

    def _named_subject(self, fact, target, statement, preceding):
        names = self.labels
        if (
            contains_name(statement, fact["target"], peers=names)
            or contains_name(
                exam_key(statement),
                exam_key(fact["target"]),
                peers=map(exam_key, names),
            )
            or (target and contains_name(statement, target.identifier))
        ):
            return True
        # A separate subject line is usable only when the report is linked
        # to one target and the immediately preceding subject is also cited.
        if (
            not target
            or self.version.target_ids != [target.id]
            or not re.search(r"(?:上述|该)(?:结节|病灶|目标)", statement)
        ):
            return False
        previous = preceding.rstrip("。！？；;\n \t\r")
        start = len(previous) - len(target.label)
        return (
            start >= 0
            and contains_name(previous, target.label, start, peers=names)
            and any(
                self.job.mapping[q["ref"]] == self.version.id
                and q["start"] <= len(previous) - len(target.label)
                and q["end"] >= len(previous)
                for q in fact["evidence"]
            )
        )

    def proposed_period(self, fact, target=None):
        timing = fact["timing"]
        proposed = period(timing)
        exam = exam_key(fact["exam"])
        if (
            not proposed
            or exam == "未说明"
            or not any(
                exam_present(exam, exam_key(text)) for text in self.current_quotes(fact)
            )
        ):
            return None
        peers = {
            other["target"]
            for other in self.result.validated["result"]["candidates"]
            if other.get("timing") and other["target"] != fact["target"]
        }
        # An omitted peer is still named in the signed document. Two subjects
        # in one instruction require attribution, even if one was not extracted.
        peers.update(
            self.targets[tid].label
            for tid in self.version.target_ids
            if tid in self.targets and self.targets[tid].label != fact["target"]
        )
        # Inspect the signed text on both sides of each *located* time. A
        # quotation itself can end just before a day or an interval separator.
        text = self.version.content
        for q in fact["evidence"]:
            if self.job.mapping[q["ref"]] != self.version.id:
                continue
            for match in re.finditer(re.escape(timing["raw"]), q["quote"]):
                before = text[: q["start"] + match.start()]
                after = text[q["start"] + match.end() :]
                # 到/至 alone can introduce a destination or a single date.
                if (
                    _LEFT_ENDPOINT.search(before)
                    or _RIGHT_ENDPOINT.match(after)
                    or (timing["precision"] == "month" and _MONTH_SUFFIX.match(after))
                ):
                    continue
                # Check the signed instruction even if the model missed a peer
                # or cut an explicit condition out of a verbatim citation.
                left = _BREAK.split(before)[-1]
                right = _BREAK.split(after, maxsplit=1)[0]
                instruction = left + timing["raw"] + right
                statement = exam_key(instruction)
                if (
                    not self._named_subject(
                        fact, target, instruction, before[: len(before) - len(left)]
                    )
                    or not exam_present(exam, statement)
                    # Compacting "结节1 2026年" would join a peer's number
                    # to the date. Check both the signed and compact forms.
                    or any(
                        contains_name(instruction, t)
                        or contains_name(statement, exam_key(t))
                        for t in peers
                    )
                    or _QUALIFIED.search(statement)
                    or re.search(
                        r"\d{4}(?:年|-)[0-9]{1,2}", exam_key(left + "，" + right)
                    )
                ):
                    continue
                if fact.get("action") == "replace" and (
                    not _CHANGE.search(statement) or _UNCHANGED.search(statement)
                ):
                    continue
                return proposed
        return None

    def confirmed_change(self, target):
        return bool(
            target
            and self.doc.kind == "CONSULT"
            and self.version.conclusion == "CONFIRMED"
            and self.version.parent_id
            and self.fact["action"] == "replace"
            and self.cites_target(target, self.fact)
            and self.proposed_period(self.fact, target)
        )
