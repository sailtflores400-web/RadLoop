"""Route, scope ceiling and wire validators come from the distributed Zod-generated spec."""

import logging
from functools import lru_cache

import yaml
from jsonschema import Draft202012Validator, FormatChecker

from .db import ROOT
from .errors import Rejected, valid


@lru_cache
def schema():
    spec = yaml.safe_load((ROOT / "frontend/contracts/openapi.yaml").read_text())
    spec["paths"] = {
        p: {m: op for m, op in endpoints.items() if not op.get("x-mock-only")}
        for p, endpoints in spec["paths"].items()
        if any(not op.get("x-mock-only") for op in endpoints.values())
    }
    return spec


@lru_cache
def routes():
    return {
        op["operationId"]: (m.upper(), p, op)
        for p, methods in schema()["paths"].items()
        for m, op in methods.items()
    }


@lru_cache
def validator(operation, output):
    method, _, op = routes()[operation]
    if output:
        shape = op["responses"]["200"]["content"]["application/json"]["schema"][
            "properties"
        ]["data"]
    elif method == "GET":
        shape = {
            "type": "object",
            "properties": {
                p["name"]: p["schema"] for p in op["parameters"] if p["in"] == "query"
            },
            "additionalProperties": False,
        }
    else:
        shape = next(iter(op["requestBody"]["content"].values()))["schema"]
    return Draft202012Validator(
        {"components": schema()["components"], "allOf": [shape]},
        format_checker=FormatChecker(),
    )


def validate_text(value):
    if isinstance(value, dict):
        for key, entry in value.items():
            validate_text(key)
            validate_text(entry)
    elif isinstance(value, list):
        for entry in value:
            validate_text(entry)
    elif isinstance(value, str):
        valid("\x00" not in value and (not value or value.strip()), "请检查空白字符")
        try:
            value.encode("utf-8")
        except UnicodeEncodeError:
            valid(False, "含无效 Unicode 字符")


def validate(operation, data, output=False):
    if not output:
        valid(isinstance(data, dict))
        if routes()[operation][0] == "GET":
            for k in ("page", "pageSize"):
                if k in data:
                    valid(
                        str(data[k]).isascii()
                        and str(data[k]).isdigit()
                        and len(str(data[k])) < 10
                    )
                    data[k] = int(data[k])
    e = next(validator(operation, output).iter_errors(data), None)
    if e:
        field = ".".join(map(str, e.absolute_path)) or "body"
        if output:
            logging.getLogger(__name__).error(
                "Response schema failure %s %s %s", operation, field, e.validator
            )
            raise Rejected(500, "CONTRACT_ERROR", "响应契约不匹配，操作已回滚")
        raise Rejected(
            422,
            "VALIDATION_ERROR",
            "请检查提交字段与格式",
            {field: "格式或取值不符合要求"},
        )
    if not output:
        valid(
            not (data.get("from") and data.get("to")) or data["from"] <= data["to"],
            "筛选时间范围无效",
        )
        validate_text(data)
