"""Conservative exclusions for a cited assessment, never a clinical classifier."""

import re
from collections.abc import Iterable, Iterator
from dataclasses import dataclass

TERMINATORS = "。！？；\n"
# Keep the stored quote offsets and selectable sentences unchanged. Pasted
# punctuation can still separate assertions within a quote. Preserve numeric
# measurements and dates such as 5.2 mm or 2026.01.10.
_SENTENCES = re.compile(rf"(?:[^{TERMINATORS}.．!?]|(?<=\d)[.．](?=\d))+")
_ACTION = r"(?:影像(?:学)?)?(?:评价|评估|对照|比较|对比)"
_FUTURE = re.compile(
    rf"(?:暂?不再?)?建议|(?:拟|计划)(?=[在于行]|结合|复查|随访|{_ACTION})|请(?:患者)?[于在]|下次|下轮|日后"
    r"|需?待(?:复查|[^，,]{1,20}后再)"
    r"|(?:撤销|撤回|取消)(?=[^，,]*(?:复查|随访)[^，,]*(?:建议|计划|安排))"
)
_HISTORY = re.compile(
    r"(?<![与同较比])(?<!对照)(?:(?:详|参)?见)?"
    r"(?:上次|上轮|前次|既往|此前|原先|原报告|原记录中|病史|仅转录|仅摘录)"
)
_CURRENT = re.compile(r"本次|此次|本轮|当次|现已")
_SITE = re.compile(r"[左右双](?:侧?肺|侧.{0,8}结节)|[上下中]叶.{0,8}结节")
_CORRECTION = re.compile(r"(?:补充)?更正(.+?)(?:一句|一处|为)[，,:：]?")
_EXTENT = rf"(?:检查|扫描|扫查|摄片|成像|{_ACTION})"
# Negation governs the act of evaluation, not findings such as 未见增大.
_NEGATIVE = r"(?:未|没(?:有)?|无法|不能|难以|不|无)"
_VERB = r"(?:进行|完成|作出?|做|行|予以?|实施|出具)"
_MANNER = r"(?:单独|独立|分别|明确|正式|任何|有效|充分|相关|可靠|专门)"
_WITH = r"(?:与|同)(?:前片|原片|旧片|既往影像|上次|前次)"
# Once the subject has been removed, 显示 with a finding as its object
# negates that finding. A bare 未显示 or an image location is different.
_NOT_SHOWN = re.compile(
    rf"{_NEGATIVE}能?(?:清晰|清楚|充分)?显示(?=$|[，,在于])"
    rf"|未(?:见|显示){_MANNER}?{_ACTION}(?=$|[，,]|资料|依据|描述|记录|结果|结论)"
    rf"|{_NEGATIVE}(?:能|被|予以?|作)?(?:描述|提及|记载|涉及)(?=$|[，,])"
)
_OUT_OF_SCOPE = re.compile(
    rf"{_NEGATIVE}(?:将|把|被)?(?:纳入|列入|包括在|包含在|属于){_EXTENT}"
    rf"|{_EXTENT}(?:范围)?{_NEGATIVE}能?(?:覆盖|包括|包含|涉及|含)"
    rf"|{_EXTENT}范围以?外|{_NEGATIVE}(?:出现)?在{_EXTENT}范围"
    rf"|{_NEGATIVE}能?(?:扫及|摄及)"
)
_UNRESOLVED = re.compile(
    rf"{_NEGATIVE}[能可]?(?:对|为|就|被(?:报告)?|针对|{_WITH})?{_MANNER}?(?:{_VERB}{_MANNER}?)?{_ACTION}"
    rf"|(?:缺少|缺乏){_MANNER}?{_ACTION}(?:资料|依据|结果|记录|结论)"
    rf"|{_ACTION}(?:工作)?尚?{_NEGATIVE}能?{_VERB}"
    rf"|{_ACTION}(?:意见|结果|结论)?尚?待(?:补|定|确认|核实)"
    rf"|仅记录|(?:待|需|暂缓)(?:进一步)?(?:{_ACTION}|核实|补证)"
    r"|(?:无法|未能?|不能|难以)(?:作出)?(?:判定|判断|评判|确定|确认|明确是否|结论)"
    r"|未取得(?:影像|图像)|(?:无|缺少)(?:影像|图像)资料"
    rf"|不确定|(?:资料|依据)不足|(?:缺少|缺乏)(?:资料|依据)|不具备{_ACTION}条件|不明确"
    rf"|(?:是否|能否).{{0,10}}{_ACTION}"
)
_REVOKED = re.compile(
    r"(?:结论|评价|评估|比较|对照|对比).{0,8}(?:撤回|撤销|作废|暂停采信)"
    r"|(?:撤回|撤销).{0,24}(?:结论|评价|评估|比较|对照|对比)"
)
# A subject heading or an encounter reason can contain the full lesion name
# and no finding at all. Match the *whole* residual clause, so an observation
# after the heading still counts. Do not require a particular clinical finding.
_EXAM = r"(?:检查|复查|随访)"
_MENTION_ONLY = re.compile(
    rf"(?:患者)?仅?(?:{_EXAM}|报告|材料)?已?(?:登记|上传|签收|提交|归档|完成检查|预约)了?的?(?:{_EXAM}?报告)?"
    rf"|仅?(?:列为|作为|为|是)?(?:{_EXAM}(?:目的|对象|原因|指征|目标)?|就诊原因)(?:为|是)?{_EXAM}?"
    rf"|(?:请|需|待)补充(?:{_EXAM}|资料|报告)"
    r"|(?:为|是|的|仅作为|上述|临床提示|临床诊断)|.*仅(?:提及|记载)"
)
# After removing the target, an appointment alone (even with a date and
# modality) is not a finding. Keep actual observations before or after it.
_VISIT = r"(?:复查|再查|随访|复诊|复摄|复评)"
_PROTOCOL = r"(?:[胸腹肺头颈腰上全身部双]{1,4}|低剂量|薄层|增强|平扫){0,3}"
_MODALITY = r"(?:CT|MRI?|超声|磁共振|平片|X线|胸片)"
_BOOKING = re.compile(r"^(?:患者)?仅?已?(?:完成)?(?:预约|登记)了?")
# Identify a slot before punctuation folding can turn 09:30 into a bare
# number. Do not discard unqualified digits, decimal measurements or units.
_CLOCK_NUMBER = r"[\d零〇一二两三四五六七八九十]{1,3}"
_CLOCK = (
    r"(?:(?:[01]?\d|2[0-3])\s*[:：]\s*[0-5]\d(?:\s*[:：]\s*[0-5]\d)?"
    rf"|{_CLOCK_NUMBER}\s*[时点](?:\s*(?:半|整|{_CLOCK_NUMBER}\s*分))?)"
)
_SLOT = re.compile(rf"(?<![\d.．]){_CLOCK}(?:\s*[-–—~～至到]\s*{_CLOCK})?(?!\d)")
# Exam and facility are free text (up to 80 code points). Recognize the
# labelled fields or "date time · facility · exam" on the doctor's card.
# _scope preserves clause boundaries as Chinese commas. The reschedule form
# can also place the next label directly after a space. Bound each field
# separately, keeping whitespace outside the limit and avoiding backtracking.
_BOOKING_FIELD = re.compile(
    r"(?:检查(?:医院|项目)[为是]?|(?<!\w)医院(?=[:：\s])|(?<=时段)\s*+·\s*+[^，]{1,80}\s*+·)"
    r"[\s:：]*+(?P<value>[^，]{1,80}?)(?=，|$|\s++(?:检查)?医院[:：\s])"
)
_STUDY = rf"(?:{_VISIT}|检查|扫描|{_MODALITY}|报告|结果)"
_STUDY_RESULT = rf"{_STUDY}\s*(?:显示|提示|写明|示|见)"
_DIMENSION = r"(?:[长短直]径|大小)\s*[约为]?\s*\d"
_RESULT_VERB = rf"(?:{_STUDY_RESULT}|(?:可|未能?)(?:见|显示)|发现|表现为)"
# Keep a result written immediately after the field. These are boundaries
# for metadata removal, never sufficient evidence of an assessment.
_RESULT_START = re.compile(
    rf"{_RESULT_VERB}|较前|{_DIMENSION}",
    re.IGNORECASE,
)
# A slot, scan parameter or other subject can itself be "unchanged".
# Such attributes never describe the target. A study result can start
# a separate assertion even if it immediately follows those fields.
_PROCESS_SUBJECT = re.compile(
    r"预约|登记|改期|安排|计划|排期|时间|日期|时段|间隔|排队|患者情况|层厚|方案|方式|待"
)
# Distinguish dimensions from dates, and findings from the progress of a
# booking. A result verb needs an object other than another workflow event.
_MEASUREMENT = re.compile(
    rf"\d(?:[cm]m|[厘毫]米)(?!薄层|层厚|扫描|{_PROTOCOL}{_MODALITY})"
    rf"|{_DIMENSION}",
    re.IGNORECASE,
)
_NEW_ASSERTION = re.compile(
    rf"{_STUDY_RESULT}|{_DIMENSION}|{_WITH}(?:{_ACTION}|相比)(?=.)", re.IGNORECASE
)
_DESCRIBED = re.compile(_RESULT_VERB, re.IGNORECASE)
_PROCESS_OBJECT = re.compile(
    rf"{_STUDY}|{_PROCESS_SUBJECT.pattern}|材料|资料|领取|上传|提交|签收|归档|审核|签发|通知"
    r"|^(?:尚|正在|仍在|暂|请|需|已)",
    re.IGNORECASE,
)
_OBSERVATION = re.compile(
    rf"已(?:完成)?{_ACTION}|(?:[较比](?:前|上次|原片)|{_WITH}).+"
    r"|(?:形态|密度|边界|边缘|轮廓|呈(?!交|报)).+|仍可见|已钙化"
    r"|同前|稳定|缩小|增[大多长厚]|减[小少]|变[大小]|吸收|消退|消失|未变|相仿|复发"
    r"|(?:无|没有)(?:明显|显著|新)?(?:改变|变化|异常)|(?:改变|变化)不明显"
)
_VISIT_ONLY = re.compile(
    r"(?:(?:若|如果|如有|如出现).{0,32}?)?"
    r"(?:计划|请|拟|需|应|暂?(?:无[需须]?|不必|不再)(?:安排)?)?[于在]?[下明次]?"
    r"[\d零〇一二三四五六七八九十两半年个月周天日号至到\-~～—/.]{0,32}(?:后|内|左右)?"
    rf"(?:{_VISIT}{_PROTOCOL}{_MODALITY}?(?:增强|平扫)?|行?{_PROTOCOL}{_MODALITY}{_VISIT})"
    r"(?:及|并|重点)?(?:对照|观察|追踪)?",
    re.IGNORECASE,
)


_CODE_PAIR = re.compile(r"[\dA-Za-zＡ-Ｚａ-ｚ_]{2}")


def _name_positions(
    text: str, name: str, start: int = 0, end: int | None = None
) -> Iterator[int]:
    """Do not read 结节1 out of 结节10, even when the citation cuts off the 0.

    Use the original text on both sides of the cited span. A word boundary
    would also reject ordinary Chinese predicates such as 结节1较前稳定.
    """
    if not name:
        return
    at = text.find(name, start, end)
    while at != -1:
        stop = at + len(name)
        left = at and _CODE_PAIR.fullmatch(text[at - 1 : at + 1])
        right = _CODE_PAIR.fullmatch(text[stop - 1 : stop + 1])
        if not left and not right:
            yield at
        at = text.find(name, at + 1, end)


def contains_name(
    text: str,
    name: str,
    start: int = 0,
    end: int | None = None,
    *,
    peers: Iterable[str] = (),
) -> bool:
    """Exclude spans belonging to a different, more specific name in this chart.

    Compare with registered names, never assume the digit after a label is an
    identifier. '结节5.2mm' is still a measurement without a competing target.
    Check the whole signed text even if a model cut its quote at '结节'.
    """
    longer = {p for p in peers if name != p and name in p}
    positions = _name_positions(text, name, start, end)
    if not longer:
        return next(positions, None) is not None
    occupied = set()
    for peer in longer:
        offsets = tuple(_name_positions(peer, name))
        for at in _name_positions(text, peer):
            occupied.update(at + i for i in offsets)
    return any(i not in occupied for i in positions)


def mentions(target, text, start=0, end=None, *, peers=()):
    return contains_name(text, target.label, start, end, peers=peers) or contains_name(
        text, target.identifier, start, end
    )


def correction(statement):
    return _CORRECTION.match(statement.strip())


def _other_subject(target, text):
    # A side-switched label is a different subject even outside the usual
    # lung terminology. It can never establish identity for this target.
    opposite = {"左": "右", "右": "左"}.get(target.label[:1])
    return bool(
        _SITE.search(text)
        or (opposite and len(target.label) > 1 and opposite + target.label[1:] in text)
    )


@dataclass(frozen=True)
class OtherTargets:
    """Target identities already loaded within the same patient chart."""

    labels: frozenset[str] = frozenset()
    identifiers: frozenset[str] = frozenset()

    @classmethod
    def in_chart(cls, target, targets):
        others = [t for t in targets.values() if t.id != target.id]
        return cls(
            frozenset(t.label for t in others), frozenset(t.identifier for t in others)
        )

    def names_peer(self, text: str, *, excluding: str = "") -> bool:
        # An occurrence entirely inside the current longer name is not a peer.
        return any(
            name != excluding
            and name in text
            and contains_name(text, name, peers=(excluding,))
            for name in self.labels
        )

    def identifies_peer(self, text: str) -> bool:
        return any(i in text and contains_name(text, i) for i in self.identifiers)


_NO_PEERS = OtherTargets()
_SHARED = re.compile(r"均(?!匀|一)|皆|都|两者|二者|两处|各自")


def _scope(target, line, peers=_NO_PEERS, *, require_id=False):
    """A subject may return later in a compound sentence."""
    kept = []
    relevant = None
    # A pasted ASCII semicolon can separate targets within one selectable
    # quote. Keep its original span, including in previously signed reviews.
    for clause in re.split("[，,;]", line):
        # An explicit identifier can distinguish identical labels. A heading
        # or an appointment for A cannot take the finding in B's clause.
        other_id = peers.identifies_peer(clause)
        other_label = peers.names_peer(clause)
        if other_id or require_id:
            here = contains_name(clause, target.identifier)
        else:
            here = mentions(target, clause) and (
                not other_label or mentions(target, clause, peers=peers.labels)
            )
        if here:
            relevant = True
        elif other_id or other_label or _other_subject(target, clause):
            # "A，与 B 均缩小" explicitly shares a predicate across the comma.
            if (
                relevant
                and clause.strip().startswith(("与", "和", "及"))
                and _SHARED.search(clause)
            ):
                kept.append(clause)
                continue
            if relevant is None:
                kept.clear()
            relevant = False
        if relevant is not False:
            kept.append(clause)
    return "，".join(kept) if relevant is not None else ""


def current_clause(target, line, peers=_NO_PEERS, *, require_id=False):
    scoped = _scope(target, line, peers, require_id=require_id)
    current = scoped
    if future := _FUTURE.search(scoped):
        now = _CURRENT.search(scoped, future.end())
        current = scoped[: future.start()] + (scoped[now.start() :] if now else "")
    if not mentions(target, current):
        return ""
    # A prior comparison can be the subject of a new withdrawal. It must not
    # disappear when discarding a purely historical clause.
    if not _REVOKED.search(current):
        earlier = _HISTORY.search(current)
        if earlier:
            now = _CURRENT.search(current, earlier.end())
            current = current[now.start() :] if now else current[: earlier.start()]
    return current


def _booking_value(match: re.Match[str]) -> str:
    value = match["value"]
    result = _RESULT_START.search(value)
    return value[result.start() :] if result else "预约"


def _predicate(target, current, *, omit_booking=False):
    predicate = current.replace(target.label, "").replace(target.identifier, "")
    predicate = _SLOT.sub("时段", predicate)
    if omit_booking:
        # Only omit metadata when looking for positive support. Keep the
        # full signed wording for denials, withdrawals and addenda.
        predicate = _BOOKING_FIELD.sub(_booking_value, predicate)
        # A new current assertion can follow a booking without punctuation.
        predicate = _CURRENT.sub("，", predicate)
    return re.sub(r"[：:、“”（）()\s]|本次|此次|当次|本轮", "", predicate).strip("，")


def _observation(clause):
    if re.search("是否|有无|^(?:请|拟|需)", clause):
        return False
    if result := _NEW_ASSERTION.search(clause):
        clause = clause[result.start() :]
    description = _PROCESS_SUBJECT.split(clause, maxsplit=1)[0]
    if _MEASUREMENT.search(description) or _OBSERVATION.search(description):
        return True
    # The object of 未见 matters: 未见增大 and 未见复查报告 are different.
    if verb := _DESCRIBED.search(description):
        finding = description[verb.end() :]
        return bool(
            finding
            and not _PROCESS_OBJECT.search(finding)
            and not _MENTION_ONLY.fullmatch(finding)
        )
    return False


def _has_statement(target, line, peers):
    current = current_clause(
        target, line, peers, require_id=target.label in peers.labels
    )
    if not current:
        return False
    predicate = _predicate(target, current, omit_booking=True)
    # Look for the other name *before* stripping the current subject. In
    # "A and A2, only the latter", removing A also destroys A2.
    multiple = peers.identifies_peer(current) or peers.names_peer(
        current, excluding=target.label
    )
    if (multiple or _other_subject(target, predicate)) and (
        not _SHARED.search(current)
        or _BOOKING.match(predicate)
        or re.search(rf"(?:仅|只)(?:前者|后者|{_ACTION}|描述|提及|报告)", predicate)
    ):
        return False
    compact = predicate.replace("，", "")
    if _MENTION_ONLY.fullmatch(compact) or _VISIT_ONLY.fullmatch(
        _BOOKING.sub("", compact)
    ):
        return False
    # Unknown text (a facility, a destination, a queue status, etc.) is
    # not evidence. Require a current assertion in the target's own scope.
    return any(_observation(part) for part in predicate.split("，"))


def _unresolved(target, line, peers=_NO_PEERS):
    if mentions(target, line):
        predicate = _predicate(target, current_clause(target, line, peers))
    else:
        # A denial naming a different target belongs to that clause alone.
        # Keep unscoped withdrawals, even beside a registered peer's finding.
        predicate = "，".join(
            part
            for part in re.split("[，,;]", line)
            if not (
                _other_subject(target, part)
                or peers.identifies_peer(part)
                or peers.names_peer(part)
            )
        )
    compact = predicate.replace("，", "")
    return bool(
        _NOT_SHOWN.search(predicate)
        or _OUT_OF_SCOPE.search(compact)
        or _REVOKED.search(compact)
        or _UNRESOLVED.search(compact)
    )


def affects_parent(target, content):
    """Allow an explicit parent citation for a future-only or unrelated addendum."""
    return any(
        _predicate(target, current_clause(target, s[0])) or _unresolved(target, s[0])
        for s in _SENTENCES.finditer(content)
    )


def new_contradiction(target, before, after):
    """An unchanged old sentence can coexist with a new unscoped reversal."""
    previous = {s[0] for s in _SENTENCES.finditer(before)}
    return any(
        _unresolved(target, s[0])
        for s in _SENTENCES.finditer(after)
        if s[0] not in previous
    )


def assessment_supported(target, content, quote, *, replaced=None, peers=_NO_PEERS):
    """Check the cited words and the signed context, including other assertions.

    A quoted, superseded clause may be omitted only with a matching direct
    parent. A model-supplied substring alone cannot remove a denial.
    """
    cited = False
    for match in _SENTENCES.finditer(content):
        line = match[0]
        start = match.start()
        change = correction(line) if replaced else None
        if change and change[1] == replaced and mentions(target, replaced):
            start += len(line) - len(line.lstrip()) + change.end()
            line = content[start : match.end()]
        if _unresolved(target, line, peers):
            return False
        left, right = max(quote["start"], start), min(quote["end"], match.end())
        if (
            left < right
            and _has_statement(target, line, peers)
            and _has_statement(target, content[left:right], peers)
            and (
                not peers.labels
                or mentions(target, content, left, right, peers=peers.labels)
            )
        ):
            cited = True
    return cited


_DIGITS = str.maketrans("〇零一二三四五六七八九", "00123456789")
# Restrict the parser to an explicit comparison, preserving exactly the
# precision in the statement. A month alone never acquires a day or a year.
_COMPARISON = re.compile(
    r"(?:与|较|同|对照|对比|比较)"
    r"(?:(?:(\d{4})年)?([\d十]{1,3})月(?:([\d十]{1,3})[日号])?"
    r"|(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?(?!\d))"
)


def _part(value):
    if value is None:
        return None
    if "十" in value:
        tens, _, units = value.partition("十")
        if "十" in units:
            return -1
        return int(tens or "1") * 10 + int(units or "0")
    return int(value)


def comparison_dates(target, statement, peers=_NO_PEERS):
    dates = set()
    for part in _SENTENCES.finditer(statement):
        clause = re.sub(r"\s+", "", current_clause(target, part[0], peers)).translate(
            _DIGITS
        )
        for match in _COMPARISON.finditer(clause):
            groups = match.groups()
            dates.add(tuple(map(_part, groups[:3] if match[2] else groups[3:])))
    return dates


def unmatched(dates, exam_date):
    return {
        (y, m, d)
        for y, m, d in dates
        if m != exam_date.month
        or (y is not None and y != exam_date.year)
        or (d is not None and d != exam_date.day)
    }
