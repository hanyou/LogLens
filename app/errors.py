"""统一错误：自定义 ApiError、全局异常处理器与统一错误响应体。"""
from __future__ import annotations

from typing import Any, Optional

from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException


STATUS_TO_CODE: dict[int, str] = {
    400: "BAD_REQUEST",
    401: "UNAUTHORIZED",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED",
    415: "UNSUPPORTED_MEDIA_TYPE",
    422: "VALIDATION_ERROR",
    429: "RATE_LIMITED",
    500: "INTERNAL_ERROR",
}


class ApiError(Exception):
    """业务/契约错误，由全局处理器转为统一错误体。"""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        details: Optional[list[dict[str, Any]]] = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details or []


def build_error_response(
    request: Request,
    status_code: int,
    code: str,
    message: str,
    details: Optional[list[dict[str, Any]]] = None,
    headers: Optional[dict[str, str]] = None,
) -> JSONResponse:
    trace_id = getattr(request.state, "trace_id", None)
    body = {
        "error": {
            "code": code,
            "message": message,
            "details": details or [],
            "traceId": trace_id,
        }
    }
    return JSONResponse(status_code=status_code, content=body, headers=headers)


async def api_error_handler(request: Request, exc: ApiError) -> JSONResponse:
    return build_error_response(request, exc.status_code, exc.code, exc.message, exc.details)


async def validation_error_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    """将 FastAPI/Pydantic 的 422 改写为契约要求的 400 VALIDATION_ERROR。"""
    details: list[dict[str, Any]] = []
    for err in exc.errors():
        loc = err.get("loc") or ()
        field = str(loc[-1]) if loc else ""
        details.append({"field": field, "reason": err.get("msg", "invalid value")})
    return build_error_response(
        request, 400, "VALIDATION_ERROR", "Request validation failed", details
    )


async def http_exception_handler(
    request: Request, exc: StarletteHTTPException
) -> JSONResponse:
    status = exc.status_code
    code = STATUS_TO_CODE.get(
        status, "BAD_REQUEST" if status < 500 else "INTERNAL_ERROR"
    )
    headers = dict(exc.headers or {})
    if status == 405:
        # 不可变性契约：明确声明允许的方法（GET, POST）。
        headers["Allow"] = "GET, POST"
    message = exc.detail if isinstance(exc.detail, str) else "Request failed"
    return build_error_response(request, status, code, message, headers=headers)


async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    return build_error_response(request, 500, "INTERNAL_ERROR", "Internal server error")


def register_error_handlers(app: Any) -> None:
    app.add_exception_handler(ApiError, api_error_handler)
    app.add_exception_handler(RequestValidationError, validation_error_handler)
    app.add_exception_handler(StarletteHTTPException, http_exception_handler)
    app.add_exception_handler(Exception, unhandled_exception_handler)
