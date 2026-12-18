"""Transport and schema routing. Only bearer tokens are accepted, never cookies."""

import json
import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.exc import IntegrityError, OperationalError, SQLAlchemyError
from starlette.datastructures import UploadFile
from starlette.exceptions import HTTPException

from inference.provider import Config

from .contracts import routes, schema
from .db import ROOT, ready
from .errors import Rejected, valid
from .models.base import uid
from .services.dispatch import dispatch


def error(e, request_id):
    return JSONResponse(
        {
            "code": e.code,
            "message": str(e),
            "requestId": request_id,
            "fieldErrors": e.fields,
        },
        status_code=e.status,
    )


def json_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate JSON key")
    return result


def invalid_constant(_):
    raise ValueError("Non-finite JSON number")


async def inputs(request, op):
    if request.method == "GET":
        valid(len(request.query_params.multi_items()) == len(request.query_params))
        return dict(request.query_params), None
    valid(not request.query_params)
    if op == "upload":
        try:
            async with request.form(max_files=1, max_fields=0) as form:
                file = form.get("file")
                valid(
                    len(form.multi_items()) == 1
                    and isinstance(file, UploadFile)
                    and file.filename
                )
                raw = await file.read(20971521)
                return {"file": file.filename}, (file.content_type, raw)
        except Rejected:
            raise
        except (HTTPException, ValueError, OSError):
            raise Rejected(422, "INVALID_FILE", "仅可用 file 提交一个附件") from None
    valid(
        request.headers.get("content-type", "").split(";")[0] == "application/json",
        "需提交 JSON",
    )
    try:
        data = json.loads(
            (await request.body()).decode("utf-8"),
            object_pairs_hook=json_object,
            parse_constant=invalid_constant,
        )
        return data, None
    except (ValueError, RecursionError):
        raise Rejected(422, "INVALID_JSON", "无法解析请求") from None


def endpoint(op, config):
    async def handle(request: Request):
        request_id = uid()
        try:
            data, file = await inputs(request, op)
            auth = request.headers.get("authorization", "")
            token = auth[7:] if auth.startswith("Bearer ") else ""
            result = await run_in_threadpool(
                dispatch,
                config,
                op,
                request.path_params.get("id", ""),
                data,
                token,
                request.headers.get("idempotency-key", ""),
                request_id,
                file,
            )
            return JSONResponse({"data": result, "requestId": request_id})
        except Rejected as e:
            return error(e, request_id)
        except IntegrityError:
            return error(
                Rejected(409, "CONFLICT", "唯一性或关联约束冲突，请刷新核对"),
                request_id,
            )
        except OperationalError:
            return error(Rejected(503, "UNAVAILABLE", "数据库暂不可用"), request_id)
        except Exception as exc:
            logging.getLogger(__name__).error(
                "Request %s %s failed: %s", request_id, op, type(exc).__name__
            )
            if os.getenv("RADLOOP_TEST_RAISE") == "1":
                raise
            return error(
                Rejected(500, "INTERNAL_ERROR", "操作未完成，请凭请求编号联系管理员"),
                request_id,
            )

    return handle


def create_app(config=None, static=False):
    config = config or Config.read(os.getenv("RADLOOP_INFERENCE_CONFIG"))

    @asynccontextmanager
    async def startup(_):
        if not ready():
            raise RuntimeError("Database migration mismatch")
        yield

    app = FastAPI(lifespan=startup, docs_url=None, redoc_url=None)
    app.openapi = schema

    @app.middleware("http")
    async def protect(request, call_next):
        if request.method != "GET":
            length = request.headers.get("content-length", "")
            if (
                not length.isascii()
                or not length.isdigit()
                or len(length) > 10
                or int(length) > 21000000
            ):
                return error(Rejected(422, "BODY_LIMIT", "请求大小不合法"), uid())
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @app.get("/ready")
    def health():
        try:
            ok = ready()
        except (SQLAlchemyError, RuntimeError, OSError):
            ok = False
        return JSONResponse({"ready": ok}, status_code=200 if ok else 503)

    for name, (method, path, _) in sorted(
        routes().items(), key=lambda item: "{" in item[1][1]
    ):
        app.add_api_route(
            "/api/v1" + path,
            endpoint(name, config),
            methods=[method],
            operation_id=name,
        )
    if static:
        dist = ROOT / "frontend/dist"
        app.mount("/assets", StaticFiles(directory=dist / "assets"))

        @app.get("/{path:path}")
        async def spa(path: str):
            if path.startswith("api/"):
                return error(Rejected(404, "NOT_FOUND", "接口不存在"), uid())
            asset = (dist / path).resolve()
            return FileResponse(
                asset
                if asset.is_relative_to(dist) and asset.is_file()
                else dist / "index.html"
            )

    return app
