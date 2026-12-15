"""持久化访问层：仅 create / get_by_id / list，无 update/delete。"""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from typing import Any, Optional

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import models
from .schemas import AuditRecordCreate, fmt_dt

SORT_COLUMNS: dict[str, str] = {
    "occurredAt": "occurred_at",
    "recordedAt": "recorded_at",
}


def create(session: Session, payload: AuditRecordCreate) -> models.AuditRecordRow:
    source = payload.source
    row = models.AuditRecordRow(
        id=str(uuid.uuid4()),
        occurred_at=fmt_dt(payload.occurredAt),
        recorded_at=fmt_dt(datetime.now(timezone.utc)),
        actor_id=payload.actor.id,
        actor_name=payload.actor.name,
        actor_type=payload.actor.type,
        action=payload.action,
        resource_type=payload.resourceType,
        resource_id=payload.resourceId,
        outcome=payload.outcome.value,
        severity=payload.severity.value,
        request_id=source.requestId if source else None,
        source_json=(
            json.dumps(source.model_dump(mode="json"), ensure_ascii=False)
            if source
            else None
        ),
        details_json=(
            json.dumps(payload.details, ensure_ascii=False)
            if payload.details is not None
            else None
        ),
    )
    session.add(row)
    session.commit()
    session.refresh(row)
    return row


def get_by_id(session: Session, record_id: str) -> Optional[models.AuditRecordRow]:
    return session.get(models.AuditRecordRow, record_id)


def list_records(
    session: Session,
    *,
    page: int,
    page_size: int,
    start_time: str | None = None,
    end_time: str | None = None,
    actor: str | None = None,
    action: str | None = None,
    resource_type: str | None = None,
    resource_id: str | None = None,
    outcome: str | None = None,
    severity: str | None = None,
    request_id: str | None = None,
    sort_by: str = "occurredAt",
    sort_order: str = "desc",
) -> tuple[list[models.AuditRecordRow], int]:
    model = models.AuditRecordRow
    filters: list[Any] = []
    if start_time:
        filters.append(model.occurred_at >= start_time)
    if end_time:
        filters.append(model.occurred_at <= end_time)
    if actor:
        filters.append(model.actor_id == actor)
    if action:
        filters.append(model.action == action)
    if resource_type:
        filters.append(model.resource_type == resource_type)
    if resource_id:
        filters.append(model.resource_id == resource_id)
    if outcome:
        filters.append(model.outcome == outcome)
    if severity:
        filters.append(model.severity == severity)
    if request_id:
        filters.append(model.request_id == request_id)

    total = session.scalar(
        select(func.count()).select_from(model).where(*filters)
    ) or 0

    order_col = getattr(model, SORT_COLUMNS[sort_by])
    order_expr = order_col.asc() if sort_order == "asc" else order_col.desc()
    stmt = (
        select(model)
        .where(*filters)
        .order_by(order_expr, model.id.asc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    items = list(session.scalars(stmt).all())
    return items, total
