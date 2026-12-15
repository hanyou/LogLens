"""FastAPI 应用装配：中间件、异常处理器、路由与启动时建表。"""
from __future__ import annotations

import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request

from .auth import validate_credentials
from .db import init_db
from .errors import ApiError, build_error_response, register_error_handlers
from .routers import audit_records


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    yield


app = FastAPI(title="LogLens Audit Records API", version="1.0.0", lifespan=lifespan)

register_error_handlers(app)


AUDIT_PATH_PREFIX = "/api/v1/audit-records"


@app.middleware("http")
async def common_middleware(request: Request, call_next):
    # 每个请求生成 traceId，错误响应回带以便排障。
    request.state.trace_id = str(uuid.uuid4())

    if request.url.path.startswith(AUDIT_PATH_PREFIX):
        # 认证前置（design.md §4）：任何审计端点请求先校验凭证，
        # 未认证一律 401，先于 Content-Type/校验，避免 415 绕过认证（F-02）。
        # 中间件内抛出的异常不经过 FastAPI 注册的异常处理器，需就地转成统一错误体。
        try:
            validate_credentials(request)
        except ApiError as exc:
            return build_error_response(
                request, exc.status_code, exc.code, exc.message, exc.details
            )

        # 非 JSON 的 POST 在创建入口前置拦截为 415（AC-12），不进入校验。
        if request.method == "POST":
            content_type = request.headers.get("content-type", "")
            if not content_type.lower().startswith("application/json"):
                return build_error_response(
                    request,
                    415,
                    "UNSUPPORTED_MEDIA_TYPE",
                    "Content-Type 必须是 application/json",
                )

    return await call_next(request)


app.include_router(audit_records.router)
