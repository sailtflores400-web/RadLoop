import calendar
from datetime import date, datetime
from zoneinfo import ZoneInfo

from backend.errors import valid


def bounds(period):
    kind = period["precision"]
    if kind == "MONTH":
        valid(not period["month"].startswith("0000-"), "请输入有效年份")
        start = date.fromisoformat(period["month"] + "-01")
        return start, start.replace(day=calendar.monthrange(start.year, start.month)[1])
    if kind == "DAY":
        day = date.fromisoformat(period["date"])
        return day, day
    valid(period["start"] <= period["end"], "计划结束不能早于开始")
    return date.fromisoformat(period["start"]), date.fromisoformat(period["end"])


def in_period(day, period):
    lo, hi = bounds(period)
    return lo <= day <= hi


def overdue(r, plan):
    return (
        r.status == "OPEN"
        and plan.status == "ACTIVE"
        and bounds(plan.period)[1] < datetime.now(ZoneInfo("Asia/Shanghai")).date()
    )


def match(q, *values, status=None, kind=None, when=None, **filters):
    if q.get("status") and status != q["status"]:
        return False
    if q.get("kind") and q["kind"] not in (
        kind if isinstance(kind, (tuple, list, set)) else (kind,)
    ):
        return False
    if any(q.get(k) and q[k] != v for k, v in filters.items()):
        return False
    if when:
        if isinstance(when, datetime):
            when = when.astimezone(ZoneInfo("Asia/Shanghai")).date()
        day = when.isoformat()
        if (q.get("from") and day < q["from"]) or (q.get("to") and day > q["to"]):
            return False
    keyword = q.get("keyword", "").strip().casefold()
    return not keyword or any(
        keyword in str(v).casefold() for v in values if v is not None
    )


def page(q, items):
    skip, size = q.get("page", 1) - 1, q.get("pageSize", 20)
    return {
        "page": skip + 1,
        "pageSize": size,
        "total": len(items),
        "items": items[skip * size : (skip + 1) * size],
    }
