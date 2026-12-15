"""配置：从环境变量读取数据库地址、token->scope 映射与分页边界。

安全约定（design.md §5 / R2）：token 必须由部署方显式注入，系统不内置任何默认凭证。
缺失或非法配置时快速失败，避免以公开可猜测的写凭证启动审计写入接口。
"""
from __future__ import annotations

import json
import os
from typing import Any


class ConfigurationError(RuntimeError):
    """配置缺失或非法；在启动时抛出以拒绝带不安全默认值运行。"""


class Settings:
    """运行时配置。仅在启动时读取一次环境变量。"""

    def __init__(self) -> None:
        self.db_url: str = os.getenv("AUDIT_DB_URL", "sqlite:///./audit_records.db")
        self.tokens: dict[str, list[str]] = self._load_tokens()
        self.default_page_size: int = 20
        self.max_page_size: int = 100

    @staticmethod
    def _load_tokens() -> dict[str, list[str]]:
        raw = os.getenv("AUDIT_TOKENS")
        if not raw:
            raise ConfigurationError(
                "必须通过环境变量 AUDIT_TOKENS 配置 token->scope 映射；"
                "系统不内置任何默认凭证。"
            )
        try:
            parsed: Any = json.loads(raw)
        except (ValueError, TypeError) as exc:
            raise ConfigurationError("AUDIT_TOKENS 不是合法的 JSON") from exc
        if not isinstance(parsed, dict) or not parsed:
            raise ConfigurationError("AUDIT_TOKENS 必须是非空 JSON 对象")
        tokens: dict[str, list[str]] = {}
        for token, scopes in parsed.items():
            if not isinstance(token, str) or not token:
                raise ConfigurationError("AUDIT_TOKENS 中的 token 必须为非空字符串")
            if (
                not isinstance(scopes, list)
                or not scopes
                or not all(isinstance(scope, str) for scope in scopes)
            ):
                raise ConfigurationError(
                    "AUDIT_TOKENS 中每个 token 的 scope 必须为非空字符串数组"
                )
            tokens[token] = list(scopes)
        return tokens


settings = Settings()
