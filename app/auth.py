"""Bearer Token + scope 鉴权（接口层占位，可替换为网关鉴权）。"""
from __future__ import annotations

from fastapi import Request

from .config import settings
from .errors import ApiError


def _scopes_for_request(request: Request) -> set[str]:
    header = request.headers.get("Authorization", "")
    # RFC 7235：auth-scheme 大小写不敏感。按空白拆分 scheme 与凭证后比较。
    parts = header.split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise ApiError(401, "UNAUTHORIZED", "缺少或无效的 Authorization 头")
    token = parts[1].strip()
    if not token:
        raise ApiError(401, "UNAUTHORIZED", "缺少 Bearer Token")
    scopes = settings.tokens.get(token)
    if scopes is None:
        raise ApiError(401, "UNAUTHORIZED", "无效的 Bearer Token")
    return set(scopes)


def validate_credentials(request: Request) -> set[str]:
    """仅校验凭证有效性（无效则抛 401），返回其 scopes。

    供中间件在 Content-Type 校验之前做认证前置（design.md §4 / AC-10）。
    scope 授权（403）仍由路由依赖 require_scope 完成。
    """
    return _scopes_for_request(request)


def require_scope(scope: str):
    """返回路由依赖：校验 token 是否具备指定 scope。"""

    def dependency(request: Request) -> None:
        scopes = _scopes_for_request(request)
        if scope not in scopes:
            raise ApiError(403, "FORBIDDEN", f"缺少权限 scope: {scope}")

    return dependency
