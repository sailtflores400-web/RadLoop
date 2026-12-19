"""唯一推理边界。无应用、配置或数据库依赖。字符串偏移是 Unicode 码点。"""

from datetime import date
from typing import Annotated, Literal, get_args

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    TypeAdapter,
    model_validator,
)

SchemaVersion = Literal["1.0"]
(CONTRACT_VERSION,) = get_args(SchemaVersion)
# Every model string must be representable in a JSONB evidence snapshot.
NON_BLANK = r"^[^\u0000]*[^\u0000\s][^\u0000]*$"
Text = Annotated[
    str, StringConstraints(min_length=1, max_length=800, pattern=NON_BLANK)
]
DocRef = Annotated[str, StringConstraints(pattern=r"^d[1-9][0-9]?$")]
Version = Annotated[int, Field(gt=0)]
Offset = Annotated[int, Field(ge=0)]


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


class Document(Record):
    ref: DocRef
    version: Version
    date: date
    text: Annotated[
        str, StringConstraints(min_length=1, max_length=32000, pattern=NON_BLANK)
    ]


class Input(Record):
    schemaVersion: SchemaVersion
    documents: list[Document] = Field(min_length=1, max_length=8)

    @model_validator(mode="after")
    def context(self):
        if len({d.ref for d in self.documents}) != len(self.documents):
            raise ValueError("duplicate document ref")
        if any(d.date > self.documents[-1].date for d in self.documents):
            raise ValueError("future comparison")
        return self


class ScheduleInput(Input):
    kind: Literal["schedule"]


class EvaluationInput(Input):
    kind: Literal["evaluation"]
    target: Text


class AddendumInput(Input):
    kind: Literal["addendum"]
    target: Text
    documents: list[Document] = Field(min_length=2, max_length=8)


class Quote(Record):
    ref: DocRef
    version: Version
    quote: Text
    start: Offset | None = None
    end: Offset | None = None

    @model_validator(mode="after")
    def pair(self):
        if (self.start is None) != (self.end is None):
            raise ValueError("offsets must be paired")
        return self


class Timing(Record):
    raw: Text
    precision: Literal["month", "day", "range", "relative", "unknown"]
    value: Text | None


class Fact(Record):
    target: Text
    exam: Text
    qualifiers: list[Text] = Field(max_length=16)
    evidence: list[Quote] = Field(min_length=1, max_length=16)


class Schedule(Fact):
    action: Literal["recommend", "replace", "discussion", "uncertain", "conflict"]
    timing: Timing
    scope: Text


class Evaluation(Fact):
    assessment: Literal[
        "evaluated", "explicitly_not_evaluated", "other_only", "uncertain", "conflict"
    ]


class Correction(Fact):
    action: Literal["replace", "clarify", "uncertain", "conflict"]
    replaces: Quote
    assessment: Literal[
        "evaluated", "explicitly_not_evaluated", "uncertain", "conflict"
    ]


class Addendum(Correction):
    next: Schedule | None


class Output(Record):
    schemaVersion: SchemaVersion


class ScheduleResult(Output):
    kind: Literal["schedule"]
    candidates: list[Schedule] = Field(max_length=32)


class EvaluationResult(Output):
    kind: Literal["evaluation"]
    candidates: list[Evaluation] = Field(max_length=32)


class AddendumResult(Output):
    kind: Literal["addendum"]
    candidates: list[Addendum] = Field(max_length=32)


Request = Annotated[
    ScheduleInput | EvaluationInput | AddendumInput, Field(discriminator="kind")
]
Response = Annotated[
    ScheduleResult | EvaluationResult | AddendumResult, Field(discriminator="kind")
]
request_type = TypeAdapter(Request)
response_type = TypeAdapter(Response)


class Validated(Record):
    result: Response
    status: Literal["not_mentioned", "located"]


# Opt-in follow-up format. A future recommendation need not amend an assessment.
# Keep the 1.0 adapters and exported schemas intact for persisted jobs and peers.
ReviewVersion = Literal["1.1"]
(REVIEW_VERSION,) = get_args(ReviewVersion)


class ReviewInput(EvaluationInput):
    schemaVersion: ReviewVersion


class SupplementInput(AddendumInput):
    schemaVersion: ReviewVersion


class Withdrawal(Record):
    target: Text
    replaces: Quote
    evidence: list[Quote] = Field(min_length=1, max_length=16)


class ReviewResult(EvaluationResult):
    schemaVersion: ReviewVersion
    recommendations: list[Schedule] = Field(max_length=32)


class SupplementResult(Record):
    schemaVersion: ReviewVersion
    kind: Literal["addendum"]
    candidates: list[Correction] = Field(max_length=32)
    recommendations: list[Schedule] = Field(max_length=32)
    withdrawals: list[Withdrawal] = Field(max_length=32)


ReviewRequest = Annotated[ReviewInput | SupplementInput, Field(discriminator="kind")]
ReviewResponse = Annotated[ReviewResult | SupplementResult, Field(discriminator="kind")]


class ValidatedReview(Record):
    result: ReviewResponse
    status: Literal["not_mentioned", "located"]


FORMATS = {
    CONTRACT_VERSION: (request_type, response_type, Validated),
    REVIEW_VERSION: (
        TypeAdapter(ReviewRequest),
        TypeAdapter(ReviewResponse),
        ValidatedReview,
    ),
}
