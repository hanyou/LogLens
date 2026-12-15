"""测试夹具：隔离的 SQLite、TestClient、鉴权头工厂与种子数据工具。"""
from __future__ import annotations

import os
import tempfile

# 必须在导入 app 之前设置，避免 lifespan 在运行目录产生数据库文件。
_TMPDIR = tempfile.mkdtemp(prefix="loglens-test-")
os.environ["AUDIT_DB_URL"] = f"sqlite:///{_TMPDIR}/lifespan.db"
os.environ["AUDIT_TOKENS"] = (
    '{"write-token":["audit:write","audit:read"],"read-token":["audit:read"]}'
)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from app import models  # noqa: E402,F401  注册表到 Base.metadata
from app.db import Base, get_session  # noqa: E402
from app.main import app  # noqa: E402

WRITE_TOKEN = "write-token"
READ_TOKEN = "read-token"


def auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def make_payload(**overrides) -> dict:
    payload = {
        "occurredAt": "2026-07-15T10:00:00Z",
        "actor": {"id": "user-1", "name": "Alice", "type": "user"},
        "action": "LOGIN",
        "resourceType": "user",
        "resourceId": "user-1",
        "outcome": "success",
        "severity": "info",
        "source": {"ip": "127.0.0.1", "userAgent": "pytest", "requestId": "req-1"},
        "details": {"note": "ok"},
    }
    payload.update(overrides)
    return payload


@pytest.fixture()
def client():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    TestSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    def override_get_session():
        session = TestSession()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_session] = override_get_session
    try:
        with TestClient(app) as test_client:
            yield test_client
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def create_record(client, **overrides) -> dict:
    """经公开 API 创建一条记录，返回响应体。"""
    response = client.post(
        "/api/v1/audit-records",
        json=make_payload(**overrides),
        headers=auth(WRITE_TOKEN),
    )
    assert response.status_code == 201, response.text
    return response.json()
