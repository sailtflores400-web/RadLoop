"""Pure projection of a validated candidate into supported local time precision."""

import re
from dataclasses import dataclass
from datetime import date

from backend.models.clinical import (
    Report,
    ReportVersion,
)
from backend.models.work import Job, Result

from .core import digest


def period(timing):
    data = timing.get("value") or ""
    if (
        timing["precision"] == "month"
        and re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])", data)
        and not data.startswith("0000")
    ):
        return {"precision": "MONTH", "month": data}
    if timing["precision"] == "day":
        try:
            return {"precision": "DAY", "date": date.fromisoformat(data).isoformat()}
        except ValueError:
            return None
    return None


@dataclass
class Candidate:
    job: Job
    result: Result
    doc: Report
    version: ReportVersion
    fact: dict

    @property
    def identity(self):
        return digest([self.version.id, self.fact])
