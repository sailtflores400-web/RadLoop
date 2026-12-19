"""Reconcile current assessments and future proposals as independent statements."""

from collections import defaultdict

from backend.models.clinical import Recommendation

from .assessment_text import TERMINATORS, assessment_supported, new_contradiction
from .core import digest, insert
from .facts import exam_key


def location(candidate, quote):
    return (
        candidate.job.mapping[quote["ref"]],
        quote["start"],
        quote["end"],
        quote["quote"],
    )


def supported(candidate, target):
    """Exclude obvious contradictions. No positive finding is a clinical decision."""
    fact = candidate.fact
    if not candidate.cites_target(target, fact):
        return False
    if fact.get("assessment") != "evaluated":
        return True
    old = fact.get("replaces", {}).get("quote", "").rstrip(TERMINATORS)
    return any(
        assessment_supported(target, candidate.version.content, q, replaced=old)
        for q in fact["evidence"]
        if candidate.job.mapping[q["ref"]] == candidate.version.id
    )


def replacements(candidates, target):
    # A correct offset on the left lung does not retire a separate right-lung assertion.
    sources = defaultdict(set)
    for c in candidates:
        if c.cites_target(target, c.fact):
            for q in c.fact["evidence"]:
                key = location(c, q)
                if key[0] == c.version.id and (
                    target.label in key[-1] or target.identifier in key[-1]
                ):
                    sources[key].add(c.identity)
    retired = set()
    pending = set()
    for c in candidates:
        if c.doc.kind != "SUPPLEMENT":
            continue
        if not c.fact:
            # Empty extraction is allowed for unrelated or future-only notes.
            # A reversal in the signed text still needs review. It cannot
            # retire a specific parent assertion without a located replacement.
            if new_contradiction(target, "", c.version.content):
                pending.add(c.version.id)
            continue
        old = c.fact.get("replaces")
        if (
            not old
            or not supported(c, target)
            or c.fact.get("action") not in ("replace", "clarify")
        ):
            pending.add(c.version.id)
            continue
        key = location(c, old)
        if key[0] != c.version.parent_id or not sources.get(key):
            pending.add(c.version.id)
        elif c.fact["action"] == "replace":
            retired.update(sources[key])
    return retired, pending


def proposals(items):
    # 1.0 attached a proposal to its correction. 1.1 carries the independent
    # statements once per extraction, even when no assessment was made.
    for c in items:
        if c.fact.get("next"):
            yield c, c.fact["next"]
    source = items[0]
    for item in source.result.validated["result"].get("recommendations", []):
        yield source, item


def proposal_evidence(items, suggestions):
    quotes = {}
    for candidate, fact in [*((c, c.fact) for c in items), *suggestions]:
        refs = list(fact.get("evidence", []))
        if fact.get("replaces"):
            refs.append(fact["replaces"])
        for q in refs:
            key = location(candidate, q)
            vid, start, end, quote = key
            quotes[key] = {"versionId": vid, "start": start, "end": end, "quote": quote}
    return list(quotes.values())


def reconcile_next(chart, r, groups, pending):
    target = chart.targets[r.target_id]
    recs = {
        rec.source_version_id: rec
        for rec in chart.proposals[r.id]
        if rec.status != "STALE"
    }
    suggestions = []
    withdrawals = []
    for vid, items in groups.items():
        c = items[0]
        for w in c.result.validated["result"].get("withdrawals", []):
            withdrawals.append((c, w))
        for source, proposal in proposals(items):
            if vid not in pending or not source.fact.get("next"):
                suggestions.append((source, proposal))
    if not suggestions and not withdrawals:
        return

    evidence = {c.version.id for c, _ in suggestions + withdrawals}
    items = [c for vid in evidence for c in groups[vid]]
    items.sort(key=lambda c: (c.version.created_at, c.version.id))
    source_quotes = {
        location(c, q)
        for c, proposal in suggestions
        if c.cites_target(target, proposal)
        for q in proposal["evidence"]
        if c.job.mapping[q["ref"]] == c.version.id
        and (target.label in q["quote"] or target.identifier in q["quote"])
    }
    if withdrawals:
        matched = all(
            c.cites_target(target, w)
            and c.version.parent_id == location(c, w["replaces"])[0]
            and location(c, w["replaces"]) in source_quotes
            for c, w in withdrawals
        )
        # Even a verbatim withdrawal is a candidate. Fence the pending proposal
        # and ask a clinician, leaving signed decisions and registered tasks intact.
        chart.issue(
            [r.id, "withdrawal"],
            "DATA_GAP",
            "下一轮建议撤销待核实" if matched else "撤销范围待核实",
            "请核对所指建议、父版原句与已审定安排",
            items,
            target=r.target_id,
            r=r,
            nextReview=True,
        )
        return

    effective = set()
    invalid = False
    for c, proposal in suggestions:
        proposed = c.proposed_period(proposal, target)
        exam = proposal["exam"]
        if (
            not proposed
            or len(exam) > 80
            or exam == "未说明"
            or not c.cites_target(target, proposal)
            or proposal["action"] != "recommend"
            or proposal["qualifiers"]
        ):
            invalid = True
        effective.add((digest(proposed), exam_key(exam)))
    # Respect a doctor's earlier correction to the proposed period. Compare
    # separate sources, never treat the corrected value as another model output.
    prior = [
        rec
        for vid, rec in recs.items()
        if vid not in evidence and rec.status in ("CONFIRMED", "PENDING_REVIEW")
    ]
    if (
        invalid
        or len(effective) != 1
        or any(
            (digest(rec.period), exam_key(rec.exam)) not in effective for rec in prior
        )
    ):
        chart.issue(
            [r.id, "next"],
            "DATA_GAP",
            "下一轮依据待核实" if invalid else "下一轮建议存在冲突",
            "请核对建议原文、限制条件、检查项目及时间",
            items,
            target=r.target_id,
            r=r,
            additional=[rec.source_version_id for rec in prior],
            nextReview=True,
        )
        return
    if prior or any(
        other.target_id == r.target_id
        and other.sequence > r.sequence
        and other.status != "CANCELLED"
        for other in chart.rounds.values()
    ):
        return
    # A repeated suggestion in another document supplies more evidence, not a
    # second pending action. Prefer the original row, including a signed one.
    c, proposal = min(
        suggestions,
        key=lambda pair: (
            pair[0].version.id not in recs,
            pair[0].version.created_at,
            pair[0].version.id,
        ),
    )
    vid = c.version.id
    rec = recs.get(vid)
    if rec and (rec.id not in chart.automatic or rec.status != "PENDING_REVIEW"):
        return
    proposed = c.proposed_period(proposal, target)
    if not rec:
        rec = insert(
            chart.db,
            Recommendation,
            round_id=r.id,
            source_version_id=vid,
            exam=proposal["exam"],
            period=proposed,
            description=c.current_quotes(proposal)[0],
        )
    chart.issue(
        [r.target_id, r.id, vid],
        "NEXT_ROUND",
        "下一轮建议 · " + proposal["timing"]["raw"],
        "单独审核下轮，本轮不自动结束",
        items,
        target=r.target_id,
        r=r,
        rec=rec,
        proposed=proposed,
        quotes=proposal_evidence(items, suggestions),
    )


def reconcile_evaluations(chart, r, candidates):
    if r.status == "CANCELLED":
        return
    target = chart.targets[r.target_id]
    retired, pending = replacements(candidates, target)
    groups = defaultdict(list)
    for c in candidates:
        groups[c.version.id].append(c)
    for vid, items in groups.items():
        group = [r.target_id, r.id, vid]
        outcomes = {
            c.fact["assessment"]
            if supported(c, target)
            else "not_mentioned"
            if not c.fact.get("target")
            else "other_only"
            if c.fact.get("assessment") == "other_only"
            else "unsupported"
            for c in items
            if c.fact and c.identity not in retired
        }
        if r.status == "OPEN" and outcomes and outcomes != {"evaluated"}:
            chart.issue(
                group,
                "INSUFFICIENT",
                "完成依据不足 · 原目标待核实",
                "保留任务，核实原件或要求补证",
                items,
                target=r.target_id,
                r=r,
                assessment=next(iter(outcomes)) if len(outcomes) == 1 else "conflict",
            )
        if vid in pending:
            chart.issue(
                group,
                "DATA_GAP",
                "更正范围待核实",
                "请核实被替换的原句和目标",
                items,
                target=r.target_id,
                r=r,
            )
    reconcile_next(chart, r, groups, pending)
