"""Verbatim text alone cannot establish a usable schedule for a linked target."""

import json

import pytest

from backend.worker import step

from .test_inference import CONFIG, book, calls, drain, findings, ledger, record
from .test_plans import plan, version
from .test_records import sign


def candidate(text, *, target="右肺上叶结节", month="9", conditions=(), ref="d1"):
    return {
        "target": target,
        "exam": "胸部 CT",
        "qualifiers": list(conditions),
        "action": "recommend",
        "timing": {
            "raw": f"2026年{month}月",
            "precision": "month",
            "value": f"2026-{int(month):02}",
        },
        "evidence": [{"ref": ref, "version": 1, "quote": text}],
        "scope": target,
    }


def respond(facts):
    def provider(*_):
        return json.dumps(
            {"schemaVersion": "1.0", "kind": "schedule", "candidates": facts}
        ).encode()

    assert step(CONFIG, "schedule-guard", provider=provider)
    drain()


@pytest.mark.parametrize(
    "mode",
    ["condition", "other", "fabricated_time", "normalized", "day", "unspecified_exam"],
)
def test_unusable_schedule_never_claims_missing(ai, mode):
    pid, target = record(ai)
    ledger(ai, target)
    label = "左肺上叶结节" if mode == "other" else "右肺上叶结节"
    conditions = ["如症状持续"] if mode == "condition" else []
    text = "".join(conditions) + f"建议2026年9月复查胸部 CT，对照{label}。"
    c = candidate(text, conditions=conditions)
    if mode == "fabricated_time":
        c = candidate(text, month="8")
    if mode == "normalized":
        c["timing"]["value"] = "2026-10"
    if mode == "day":
        c["timing"].update(precision="day", value="2026-09-01")
    if mode == "unspecified_exam":
        c["exam"] = "未说明"
    sign(ai, pid, target["id"], text)
    respond([c])
    (issue,) = findings(ai, pid)
    assert issue["kind"] == "DATA_GAP" and "漏登" not in issue["summary"]
    assert calls(pid) == 1 and ai.get("/rounds")["total"] == 0
    if mode == "other":
        detail = ai.get("/audit-findings/" + issue["id"])
        assert detail["assessment"]["match"] != "MATCH"
        assert not detail["planSuggestion"]


def test_target_evidence_is_independent_of_ledger_and_booking(ai):
    pid, item = record(ai)
    text = "建议2026年9月复查胸部 CT，对照右肺上叶结节。"
    sign(ai, pid, item["id"], text)
    respond([candidate(text)])
    before = None
    for status in (None, "PARTIAL", "UNAVAILABLE", "AVAILABLE"):
        if status:
            item = ledger(ai, item, status)
            drain()
        (issue,) = findings(ai, pid)
        d = ai.get("/audit-findings/" + issue["id"])
        assert d["assessment"]["match"] == "MATCH"
        assert "右肺上叶结节" in d["assessment"]["reason"]
        assert not before or d["assessment"] == before
        before = d["assessment"]
        assert d["ledger"] == (status or "UNAVAILABLE")
        assert bool(d["ledgerInfo"]) == bool(status)
        assert d["coverage"] == (status == "AVAILABLE")
        assert d["kind"] == ("MISSING" if d["coverage"] else "DATA_GAP")
        assert not d["appointments"]
    ap = book(ai, pid, item)
    drain()
    (issue,) = findings(ai, pid)
    d = ai.get("/audit-findings/" + issue["id"])
    assert d["assessment"] == before and d["kind"] == "MISSING"
    assert [a["id"] for a in d["appointments"]] == [ap["id"]]
    assert calls(pid) == 1 and not ai.get("/followup-tasks")["total"]


def test_previous_confirmation_is_history_after_correction(ai):
    from .test_target_integrity import correct

    pid, item = record(ai)
    text = "建议2026年9月复查胸部 CT，对照右肺上叶结节。"
    report = sign(ai, pid, item["id"], text)
    respond([candidate(text)])
    (issue,) = findings(ai, pid)
    path = "/audit-findings/" + issue["id"]
    ai.post(path + "/confirm", version(issue, comment="按原件核实"))
    assert ai.get(path)["assessment"]["match"] == "MATCH"
    d = ai.get("/reports/" + report["id"])
    correct(ai, d, "更新原件，原建议更正。", [item["id"]])
    old = ai.get(path)
    assert old["status"] == "CONFIRMED" and old["evidence"]
    assert old["assessment"]["match"] == "UNKNOWN" and not old["planSuggestion"]


def test_same_label_on_two_linked_targets_is_ambiguous(ai):
    from .test_records import target

    pid, first = record(ai)
    second = target(ai, pid, description="另一枚同名目标")
    text = "建议2026年9月复查胸部 CT，对照右肺上叶结节。"
    sign(ai, pid, None, text, targetIds=[first["id"], second["id"]])
    respond([candidate(text)])
    (issue,) = findings(ai, pid)
    d = ai.get("/audit-findings/" + issue["id"])
    assert d["assessment"]["match"] == "AMBIGUOUS"
    assert not d["targetId"] and not d["planSuggestion"]


@pytest.mark.parametrize("suffix", ("", "0", "0-truncated"))
def test_numbered_subject_must_match_the_signed_instruction(ai, suffix):
    from .test_records import target

    pid, _ = record(ai)
    label = "右肺上叶结节1"
    item = target(ai, pid, label)
    ledger(ai, item)
    sentence = f"建议2026年9月复查胸部 CT，对照{label}"
    full = sentence + ("0" if suffix else "") + "。"
    sign(ai, pid, item["id"], full)
    quote = sentence if suffix.endswith("truncated") else full
    respond([candidate(quote, target=label)])
    (issue,) = findings(ai, pid)
    detail = ai.get("/audit-findings/" + issue["id"])
    assert detail["kind"] == ("DATA_GAP" if suffix else "MISSING")
    assert (detail["assessment"]["match"] == "MATCH") is (not suffix)
    assert bool(detail["planSuggestion"]) is (not suffix)
    assert calls(pid) == 1 and ai.get("/rounds")["total"] == 0


@pytest.mark.parametrize("shared", [True, False])
def test_number_before_a_date_remains_a_separate_subject(ai, shared):
    from .test_records import target

    pid, _ = record(ai)
    first = target(ai, pid, "右肺上叶结节1")
    label = "右肺上叶结节10"
    other = target(ai, pid, label)
    ledger(ai, other)
    names = label + ("、右肺上叶结节1" if shared else "")
    instruction = f"建议{names} 2026年9月复查胸部 CT。"
    sign(ai, pid, None, instruction, targetIds=[first["id"], other["id"]])
    respond([candidate(instruction, target=label)])
    (issue,) = findings(ai, pid)
    assert issue["kind"] == ("DATA_GAP" if shared else "MISSING")
    assert calls(pid) == 1 and ai.get("/rounds")["total"] == 0


@pytest.mark.parametrize("suffix", ["", "乙"])
def test_longer_registered_name_outside_the_quote_cannot_supply_a_target(ai, suffix):
    from .test_records import target

    pid, item = record(ai)
    ledger(ai, item)
    target(ai, pid, "右肺上叶结节乙")
    quote = "建议2026年9月复查胸部 CT，对照右肺上叶结节"
    sign(ai, pid, item["id"], quote + suffix + "。")
    respond([candidate(quote)])
    (issue,) = findings(ai, pid)
    detail = ai.get("/audit-findings/" + issue["id"])
    assert detail["kind"] == ("DATA_GAP" if suffix else "MISSING")
    assert bool(detail["planSuggestion"]) is (not suffix)
    assert calls(pid) == 1 and ai.get("/rounds")["total"] == 0


def test_corrected_report_keeps_history_but_retires_target_advice(ai):
    from .test_target_integrity import correct

    pid, item = record(ai)
    ledger(ai, item)
    text = "建议2026年9月复查胸部 CT，对照右肺上叶结节。"
    report = sign(ai, pid, item["id"], text)
    respond([candidate(text)])
    (issue,) = findings(ai, pid)
    path = "/audit-findings/" + issue["id"]
    assert ai.get(path)["planSuggestion"]
    correct(
        ai, ai.get("/reports/" + report["id"]), "已更正，原建议撤回。", [item["id"]]
    )
    old = ai.get(path)
    assert old["evidence"][0]["quote"] == text
    assert old["status"] == "STALE" and old["assessment"]["match"] == "UNKNOWN"
    assert not old["planSuggestion"]


def test_unlinked_second_target_does_not_hide_the_first(ai):
    pid, target = record(ai)
    ledger(ai, target)
    first = "建议2026年9月复查胸部 CT，对照右肺上叶结节。"
    second = "左肺上叶结节建议2026年11月复查胸部 CT。"
    sign(ai, pid, target["id"], first + second)
    respond([candidate(first), candidate(second, target="左肺上叶结节", month="11")])
    issues = findings(ai, pid)
    assert {(f["kind"], f["targetId"]) for f in issues} == {
        ("MISSING", target["id"]),
        ("DATA_GAP", None),
    }
    for issue in issues:
        detail = ai.get("/audit-findings/" + issue["id"])
        (e,) = detail["evidence"]
        assert e["quote"] == (first if issue["targetId"] else second)
    assert calls(pid) == 1


def test_discussion_cannot_supersede_formal_schedule(ai):
    pid, target = record(ai)
    ledger(ai, target)
    text = "建议2026年9月复查胸部 CT，对照右肺上叶结节。"
    original = sign(ai, pid, target["id"], text)
    respond([candidate(text)])
    parent = ai.get("/reports/" + original["id"])["currentVersionId"]
    proposal = "会上讨论改至2026年8月复查胸部 CT，对照右肺上叶结节。"
    sign(
        ai,
        pid,
        target["id"],
        proposal,
        kind="CONSULT",
        conclusion="DISCUSSION",
        parentVersionId=parent,
    )
    wrong = candidate(proposal, month="8", ref="d2")
    wrong["action"] = "replace"
    respond([wrong])
    (issue,) = findings(ai, pid)
    assert issue["kind"] == "MISSING" and "9月" in issue["summary"]
    detail = ai.get("/audit-findings/" + issue["id"])
    assert not any(c["confirmed"] for c in detail["changes"])


def test_explicit_multi_target_links_are_reconciled_separately(ai):
    from .test_records import target

    pid, right = record(ai)
    left = target(ai, pid, "左肺下叶结节")
    ledger(ai, right)
    ledger(ai, left)
    first = "建议2026年9月复查胸部 CT，对照右肺上叶结节。"
    second = "左肺下叶结节建议2026年11月复查胸部 CT。"
    sign(ai, pid, None, first + second, targetIds=[right["id"], left["id"]])
    respond([candidate(first), candidate(second, target="左肺下叶结节", month="11")])
    issues = findings(ai, pid)
    assert len(issues) == 2 and {f["kind"] for f in issues} == {"MISSING"}
    for f in issues:
        month = "2026-09" if f["targetId"] == right["id"] else "2026-11"
        detail = ai.get("/audit-findings/" + f["id"])
        (citation,) = detail["evidence"]
        assert citation["quote"] == (first if month == "2026-09" else second)
        assert detail["planSuggestion"]["period"] == {
            "precision": "MONTH",
            "month": month,
        }
        assert (
            detail["planSuggestion"]["sourceVersionId"] == citation["documentVersionId"]
        )
    assert calls(pid) == 1


@pytest.mark.parametrize(
    "source",
    [
        "2026年9月13日",
        "2026年9月十三号",
        "2026年9月上旬",
        "2026年9月至10月",
        "2026年8月至2026年9月",
    ],
)
def test_shortening_a_date_or_range_to_a_month_is_not_actionable(ai, source):
    pid, t = record(ai)
    ledger(ai, t)
    line = f"建议{source}复查胸部 CT，对照右肺上叶结节。"
    sign(ai, pid, t["id"], line)
    respond([candidate(line)])
    (issue,) = findings(ai, pid)
    assert issue["kind"] == "DATA_GAP"


@pytest.mark.parametrize(
    "line",
    [
        "右肺上叶结节建议2026年9月到门诊复查胸部 CT。",
        "右肺上叶结节胸部 CT 复查时间定到2026年9月。",
    ],
)
def test_single_month_next_to_a_preposition_is_not_an_interval(ai, line):
    pid, t = record(ai)
    ledger(ai, t)
    sign(ai, pid, t["id"], line)
    respond([candidate(line)])
    (issue,) = findings(ai, pid)
    assert issue["kind"] == "MISSING"


@pytest.mark.parametrize("tail", ["13日", "至10月", "至2026年12月"])
def test_a_quote_cut_just_before_the_end_of_a_date_is_not_a_month(ai, tail):
    pid, t = record(ai)
    ledger(ai, t)
    prefix = "右肺上叶结节的胸部 CT 复查建议于2026年9月"
    sign(ai, pid, t["id"], prefix + tail + "进行。")
    respond([candidate(prefix)])
    (issue,) = findings(ai, pid)
    assert issue["kind"] == "DATA_GAP"
    assert not ai.get("/audit-findings/" + issue["id"]).get("planSuggestion")


def test_unquoted_exam_is_never_prefilled_or_matched_to_a_booking(ai):
    pid, t = record(ai)
    ledger(ai, t)
    book(ai, pid, t)
    line = "右肺上叶结节建议2026年9月复查胸部 MRI。"
    sign(ai, pid, t["id"], line)
    respond([candidate(line)])
    (issue,) = findings(ai, pid)
    assert issue["kind"] == "DATA_GAP"
    detail = ai.get("/audit-findings/" + issue["id"])
    assert not detail["appointments"] and not detail.get("planSuggestion")


def test_one_paragraph_cannot_attribute_the_other_targets_month(ai):
    from .test_records import target

    pid, right = record(ai)
    left = target(ai, pid, "左肺下叶结节")
    ledger(ai, right)
    ledger(ai, left)
    line = (
        "右肺上叶结节建议2026年9月复查胸部 CT。左肺下叶结节建议2026年11月复查胸部 CT。"
    )
    sign(ai, pid, None, line, targetIds=[right["id"], left["id"]])
    respond([candidate(line, month="11"), candidate(line, target="左肺下叶结节")])
    assert [f["kind"] for f in findings(ai, pid)] == ["DATA_GAP", "DATA_GAP"]
    for f in findings(ai, pid):
        detail = ai.get("/audit-findings/" + f["id"])
        assert detail["assessment"]["match"] != "MATCH"


def test_registration_uses_the_same_exam_comparison_as_the_evidence(ai):
    pid, t = record(ai)
    ledger(ai, t)
    existing = book(ai, pid, t)
    text = "右肺上叶结节建议2026年9月复查胸部CT。"
    sign(ai, pid, t["id"], text)
    respond([dict(candidate(text), exam="胸部CT")])
    (issue,) = findings(ai, pid)
    path = "/audit-findings/" + issue["id"]
    detail = ai.get(path)
    suggestion = detail["planSuggestion"]
    assert suggestion["exam"] == "胸部CT" and issue["kind"] == "MISSING"
    submitted = plan(pid, t["id"], suggestion["sourceVersionId"])
    submitted["exam"] = suggestion["exam"]
    result = ai.post(
        path + "/registration",
        version(
            issue, plan=submitted, comment="已核实唯一预约", publish=False, nurseId=None
        ),
    )
    drain()
    r = ai.get("/rounds/" + result["id"])
    assert r["task"]["appointmentId"] == existing["id"]
    assert r["plan"]["exam"] == "胸部CT"
    (appointment,) = ai.get("/appointments", body={"patientId": pid})["items"]
    assert appointment["roundId"] == result["id"] and appointment["exam"] == "胸部 CT"
    assert not findings(ai, pid) and calls(pid) == 1


@pytest.mark.parametrize(
    "text,exam,month",
    [
        (
            "右肺上叶结节建议2026年9月复查胸部 CT。左肺下叶结节建议2026年11月复查低剂量胸部 CT。",
            "低剂量胸部 CT",
            "9",
        ),
        (
            "右肺上叶结节建议2026年9月复查胸部 CT。左肺下叶结节建议2026年11月复查胸部 CT。",
            "胸部 CT",
            "11",
        ),
        ("右肺上叶结节建议2026年9月复查低剂量胸部 CT。", "胸部 CT", "9"),
        ("若症状持续，建议2026年9月复查胸部 CT，对照右肺上叶结节。", "胸部 CT", "9"),
        ("右肺上叶结节原定2026年9月复查胸部 CT 的建议已撤销。", "胸部 CT", "9"),
    ],
)
def test_one_candidate_cannot_borrow_or_truncate_the_instruction(ai, text, exam, month):
    # Even if a peer was completely missed, one long verbatim quote is not
    # proof that the timing and examination belong to the named target.
    pid, t = record(ai)
    ledger(ai, t)
    sign(ai, pid, t["id"], text)
    respond([dict(candidate(text, month=month), exam=exam)])
    (issue,) = findings(ai, pid)
    assert issue["kind"] == "DATA_GAP"
    assert not ai.get("/audit-findings/" + issue["id"]).get("planSuggestion")
    assert not ai.get("/rounds")["total"]


@pytest.mark.parametrize(
    "content",
    [
        "仅讨论右肺上叶结节是否提前至2026年8月复查胸部 CT，尚未形成决定，原安排不变。",
        "右肺上叶结节可考虑2026年8月复查胸部 CT。",
    ],
)
def test_signed_consultation_still_needs_a_replacement_statement(ai, content):
    pid, t = record(ai)
    ledger(ai, t)
    text = "建议2026年9月复查胸部 CT，对照右肺上叶结节。"
    original = sign(ai, pid, t["id"], text)
    respond([candidate(text)])
    parent = ai.get("/reports/" + original["id"])["currentVersionId"]
    sign(
        ai,
        pid,
        t["id"],
        content,
        kind="CONSULT",
        conclusion="CONFIRMED",
        parentVersionId=parent,
    )
    respond([dict(candidate(content, month="8", ref="d2"), action="replace")])
    (issue,) = findings(ai, pid)
    assert issue["kind"] == "DATA_GAP"
    detail = ai.get("/audit-findings/" + issue["id"])
    assert not detail.get("planSuggestion")
    assert not any(c["confirmed"] for c in detail["changes"])


@pytest.mark.parametrize("separate", [False, True])
def test_contiguous_explicit_reference_does_not_lose_a_clear_single_target(
    ai, separate
):
    pid, t = record(ai)
    ledger(ai, t)
    subject = "此次随访对象为右肺上叶结节。"
    schedule = "上述结节建议2026年9月复查胸部 CT。"
    sign(
        ai,
        pid,
        t["id"],
        subject + ("另记录左肺下叶结节。" if separate else "") + schedule,
    )
    c = candidate(subject)
    c["evidence"].extend(candidate(schedule)["evidence"])
    respond([c])
    (item,) = findings(ai, pid)
    assert item["kind"] == ("DATA_GAP" if separate else "MISSING")


@pytest.mark.parametrize(
    "instruction",
    [
        "右肺上叶结节未建议2026年9月复查胸部 CT。",
        "如咳嗽仍持续，右肺上叶结节建议2026年9月复查胸部 CT。",
        "右肺上叶结节暂拟2026年9月复查胸部 CT，尚不确定。",
        "右肺上叶结节变化不明显，建议2026年9月复查胸部 CT，追踪左肺下叶结节。",
    ],
)
def test_do_not_promote_unsupported_recommendation(ai, instruction):
    from .test_records import target

    pid, right = record(ai)
    left = target(ai, pid, "左肺下叶结节")
    ledger(ai, right)
    sign(ai, pid, None, instruction, targetIds=[right["id"], left["id"]])
    # Simulate just one verbatim candidate, missing any qualifiers and any peer.
    respond([candidate(instruction)])
    (item,) = findings(ai, pid)
    assert item["kind"] == "DATA_GAP"
    assert not ai.get("/audit-findings/" + item["id"]).get("planSuggestion")
    assert not ai.get("/rounds")["total"]
