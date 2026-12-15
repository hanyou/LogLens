"""审计记录端点：POST 创建、GET 单条、GET 列表（分页/过滤/排序）。"""
from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from .. import repository
from ..auth import require_scope
from ..config import settings
from ..db import get_session
from ..errors import ApiError
from ..schemas import (
    AuditRecord,
    AuditRecordCreate,
    ListResponse,
    parse_iso_query,
    row_to_out,
)

router = APIRouter(prefix="/api/v1/audit-records", tags=["audit-records"])


@router.post(
    "",
    status_code=201,
    response_model=AuditRecord,
    dependencies=[Depends(require_scope("audit:write"))],
)
def create_record(
    payload: AuditRecordCreate,
    session: Session = Depends(get_session),
):
    return row_to_out(repository.create(session, payload))


@router.get(
    "",
    response_model=ListResponse,
    dependencies=[Depends(require_scope("audit:read"))],
)
def list_records_endpoint(
    page: int = Query(1, ge=1),
    pageSize: int = Query(20, ge=1),
    startTime: str | None = Query(None),
    endTime: str | None = Query(None),
    actor: str | None = Query(None),
    action: str | None = Query(None),
    resourceType: str | None = Query(None),
    resourceId: str | None = Query(None),
    outcome: str | None = Query(None),
    severity: str | None = Query(None),
    requestId: str | None = Query(None),
    sortBy: str = Query("occurredAt"),
    sortOrder: str = Query("desc"),
    session: Session = Depends(get_session),
):
    if sortBy not in repository.SORT_COLUMNS:
        raise ApiError(
            400, "BAD_REQUEST", "sortBy 非法",
            [{"field": "sortBy", "reason": "not in whitelist"}],
        )
    if sortOrder not in ("asc", "desc"):
        raise ApiError(
            400, "BAD_REQUEST", "sortOrder 非法",
            [{"field": "sortOrder", "reason": "must be asc or desc"}],
        )
    if outcome is not None and outcome not in ("success", "failure"):
        raise ApiError(
            400, "BAD_REQUEST", "outcome 非法",
            [{"field": "outcome", "reason": "invalid enum"}],
        )
    if severity is not None and severity not in (
        "info", "warning", "error", "critical"
    ):
        raise ApiError(
            400, "BAD_REQUEST", "severity 非法",
            [{"field": "severity", "reason": "invalid enum"}],
        )

    start_norm = parse_iso_query(startTime, "startTime") if startTime else None
    end_norm = parse_iso_query(endTime, "endTime") if endTime else None
    if start_norm and end_norm and start_norm > end_norm:
        raise ApiError(400, "BAD_REQUEST", "startTime 不得晚于 endTime")

    effective_page_size = min(pageSize, settings.max_page_size)
    items, total = repository.list_records(
        session,
        page=page,
        page_size=effective_page_size,
        start_time=start_norm,
        end_time=end_norm,
        actor=actor,
        action=action,
        resource_type=resourceType,
        resource_id=resourceId,
        outcome=outcome,
        severity=severity,
        request_id=requestId,
        sort_by=sortBy,
        sort_order=sortOrder,
    )
    return {
        "items": [row_to_out(row) for row in items],
        "pagination": {
            "page": page,
            "pageSize": effective_page_size,
            "total": total,
        },
    }


@router.get(
    "/{record_id}",
    response_model=AuditRecord,
    dependencies=[Depends(require_scope("audit:read"))],
)
def get_record(
    record_id: str,
    session: Session = Depends(get_session),
):
    try:
        uuid.UUID(record_id)
    except (ValueError, AttributeError, TypeError):
        raise ApiError(
            400, "VALIDATION_ERROR", "id 格式非法",
            [{"field": "id", "reason": "not a valid UUID"}],
        )
    row = repository.get_by_id(session, record_id)
    if row is None:
        raise ApiError(404, "NOT_FOUND", "审计记录不存在")
    return row_to_out(row)
