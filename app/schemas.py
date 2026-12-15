"""Pydantic 模型：请求校验、响应结构与审计记录字段映射。"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from enum import Enum
from typing import Any

from pydantic import BaseModel, ConfigDict, field_validator

from .errors import ApiError


def fmt_dt(value: datetime) -> str:
    """归一化为 UTC 固定格式 YYYY-MM-DDTHH:MM:SS.ffffffZ，使字符串比较等价于时间比较。"""
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def display_dt(value: str) -> str:
    """响应展示：微秒为 0 时省略 .000000，保留客户端常见的 Z 形式。"""
    if value.endswith(".000000Z"):
        return value[:-8] + "Z"
    return value


def parse_iso_query(value: str, field: str) -> str:
    """解析列表查询中的 ISO 8601 时间参数并归一化为可比较的 UTC 字符串。"""
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (ValueError, TypeError):
        raise ApiError(
            400,
            "VALIDATION_ERROR",
            f"字段 {field} 格式非法",
            [{"field": field, "reason": "invalid ISO 8601"}],
        )
    # A6 / §6.3：时间必须带时区，naive 字符串按契约应拒绝而非当作 UTC 接受。
    if dt.tzinfo is None:
        raise ApiError(
            400,
            "VALIDATION_ERROR",
            f"字段 {field} 必须带时区",
            [{"field": field, "reason": "timezone required (Z or +/-HH:MM)"}],
        )
    return fmt_dt(dt)


class Outcome(str, Enum):
    success = "success"
    failure = "failure"


class Severity(str, Enum):
    info = "info"
    warning = "warning"
    error = "error"
    critical = "critical"


class Actor(BaseModel):
    id: str
    name: str | None = None
    type: str


class Source(BaseModel):
    ip: str | None = None
    userAgent: str | None = None
    requestId: str | None = None


class AuditRecordCreate(BaseModel):
    """客户端创建请求：id/recordedAt 由服务端生成，忽略客户端传入。"""

    model_config = ConfigDict(extra="ignore")

    occurredAt: datetime
    actor: Actor
    action: str
    resourceType: str
    resourceId: str | None = None
    outcome: Outcome
    severity: Severity = Severity.info
    source: Source | None = None
    details: dict[str, Any] | None = None

    @field_validator("occurredAt")
    @classmethod
    def require_timezone(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            raise ValueError("occurredAt must include a timezone")
        return value


class AuditRecord(BaseModel):
    """完整审计记录响应模型。"""

    id: str
    occurredAt: str
    recordedAt: str
    actor: Actor
    action: str
    resourceType: str
    resourceId: str | None = None
    outcome: str
    severity: str
    source: Source | None = None
    details: dict[str, Any] | None = None


class Pagination(BaseModel):
    page: int
    pageSize: int
    total: int


class ListResponse(BaseModel):
    items: list[AuditRecord]
    pagination: Pagination


def row_to_out(row: Any) -> dict[str, Any]:
    """ORM 行 -> API 响应字典。"""
    return {
        "id": row.id,
        "occurredAt": display_dt(row.occurred_at),
        "recordedAt": display_dt(row.recorded_at),
        "actor": {"id": row.actor_id, "name": row.actor_name, "type": row.actor_type},
        "action": row.action,
        "resourceType": row.resource_type,
        "resourceId": row.resource_id,
        "outcome": row.outcome,
        "severity": row.severity,
        "source": json.loads(row.source_json) if row.source_json else None,
        "details": json.loads(row.details_json) if row.details_json else None,
    }
