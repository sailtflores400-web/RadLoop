"""Reconcile each target and statement independently, including late addenda."""

from collections import defaultdict

from backend.models.clinical import Recommendation

from .core import insert
from .facts import period


def location(candidate, quote):
    return (
        candidate.job.mapping[quote["ref"]],
        quote["start"],
        quote["end"],
        quote["quote"],
    )


def replacements(candidates, target):
    # A correct offset on the left lung does not retire a separate right-lung assertion.
    sources = defaultdict(set)
    for c in candidates:
        if c.fact.get("target") == target.label:
            for q in c.fact["evidence"]:
                key = location(c, q)
                if key[0] == c.version.id:
                    sources[key].add(c.identity)
    retired = set()
    pending = set()
    for c in candidates:
        if c.doc.kind != "SUPPLEMENT":
            continue
        old = c.fact.get("replaces")
        if (
            not old
            or c.fact.get("target") != target.label
            or c.fact.get("action") not in ("replace", "clarify")
            or (
                target.label not in old["quote"]
                and target.identifier not in old["quote"]
            )
        ):
            pending.add(c.version.id)
            continue
        key = location(c, old)
        if key[0] != c.version.parent_id or not sources.get(key):
            pending.add(c.version.id)
        elif c.fact["action"] == "replace":
            retired.update(sources[key])
    return retired, pending


def validate_next(items, label):
    proposals = [v.fact["next"] for v in items if v.fact.get("next")]
    if not proposals:
        return None, False
    effective = set()
    for proposal in proposals:
        parsed = period(proposal["timing"])
        if (
            not parsed
            or len(proposal["exam"]) > 80
            or proposal["target"] != label
            or proposal["action"] != "recommend"
        ):
            return None, True
        effective.add((tuple(sorted(parsed.items())), proposal["exam"]))
    return proposals[0], len(effective) > 1


def proposal_evidence(items):
    quotes = []
    for candidate in items:
        fact = candidate.fact
        refs = list(fact["evidence"])
        if fact.get("replaces"):
            refs.append(fact["replaces"])
        if fact.get("next"):
            refs.extend(fact["next"]["evidence"])
        for q in refs:
            vid, start, end, quote = location(candidate, q)
            quotes.append(
                {"versionId": vid, "start": start, "end": end, "quote": quote}
            )
    return quotes


def reconcile_evaluations(chart, r, candidates):
    if r.status == "CANCELLED":
        return
    target = chart.targets[r.target_id]
    retired, pending = replacements(candidates, target)
    groups = defaultdict(list)
    for c in candidates:
        if c.identity not in retired:
            groups[c.version.id].append(c)
    recs = {
        rec.source_version_id: rec
        for rec in chart.proposals[r.id]
        if rec.status != "STALE"
    }
    for vid, items in groups.items():
        group = [r.target_id, r.id, vid]
        outcomes = {
            c.fact["assessment"]
            if c.fact.get("target") == target.label
            else "not_mentioned"
            if not c.fact.get("target")
            else "other_only"
            for c in items
        }
        if r.status == "OPEN" and outcomes != {"evaluated"}:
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
        proposal, ambiguous = validate_next(items, target.label)
        if vid in pending or ambiguous:
            chart.issue(
                group,
                "DATA_GAP",
                "更正范围待核实" if vid in pending else "下一轮依据待核实",
                "请核实被替换的原句、目标和建议时间",
                items,
                target=r.target_id,
                r=r,
            )
            continue
        if not proposal:
            continue
        proposed = period(proposal["timing"])
        rec = recs.get(vid)
        if rec and rec.id not in chart.automatic:
            # A clinician already proposed this next round from the same original.
            continue
        if not rec:
            rec = insert(
                chart.db,
                Recommendation,
                round_id=r.id,
                source_version_id=vid,
                exam=proposal["exam"],
                period=proposed,
                description=proposal["evidence"][0]["quote"],
            )
        if rec.status == "PENDING_REVIEW":
            chart.issue(
                group,
                "NEXT_ROUND",
                "下一轮建议 · " + proposal["timing"]["raw"],
                "单独审核下轮，本轮不自动结束",
                items,
                target=r.target_id,
                r=r,
                rec=rec,
                proposed=proposed,
                quotes=proposal_evidence(items),
            )
