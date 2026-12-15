"""针对评审 F-01~F-05 的回归测试：锁定修复，防止问题重现。"""
from __future__ import annotations

import pytest

from app.config import ConfigurationError, Settings
from conftest import READ_TOKEN, WRITE_TOKEN, auth, make_payload

URL = "/api/v1/audit-records"


# ---------- F-01：无硬编码默认凭证，缺失配置快速失败 ----------

def test_f01_missing_audit_tokens_fails_fast(monkeypatch):
    monkeypatch.delenv("AUDIT_TOKENS", raising=False)
    with pytest.raises(ConfigurationError):
        Settings._load_tokens()


@pytest.mark.parametrize("raw", ["", "not-json", "[]", "{}", '{"t": []}'])
def test_f01_invalid_audit_tokens_fails_fast(monkeypatch, raw):
    monkeypatch.setenv("AUDIT_TOKENS", raw)
    with pytest.raises(ConfigurationError):
        Settings._load_tokens()


def test_f01_no_write_via_unknown_token(client):
    resp = client.post(
        URL,
        json=make_payload(),
        headers={"Authorization": "Bearer totally-unknown-token"},
    )
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "UNAUTHORIZED"


# ---------- F-02：未认证 + 非 JSON 的 POST 先返回 401 ----------

def test_f02_unauth_text_plain_returns_401(client):
    resp = client.post(
        URL, content="x", headers={"Content-Type": "text/plain"}
    )
    assert resp.status_code == 401
    assert resp.json()["error"]["code"] == "UNAUTHORIZED"


def test_f02_unauth_bad_json_returns_401(client):
    resp = client.post(URL, json=make_payload())  # 合法 JSON，但无凭证
    assert resp.status_code == 401


def test_f02_authenticated_text_plain_still_415(client):
    resp = client.post(
        URL,
        content="x",
        headers={**auth(WRITE_TOKEN), "Content-Type": "text/plain"},
    )
    assert resp.status_code == 415
    assert resp.json()["error"]["code"] == "UNSUPPORTED_MEDIA_TYPE"


# ---------- F-03：Bearer scheme 大小写不敏感（RFC 7235） ----------

@pytest.mark.parametrize("scheme", ["Bearer", "bearer", "BEARER", "BeArEr"])
def test_f03_bearer_scheme_case_insensitive(client, scheme):
    resp = client.get(URL, headers={"Authorization": f"{scheme} {READ_TOKEN}"})
    assert resp.status_code == 200


# ---------- F-04：查询参数拒绝无时区时间 ----------

@pytest.mark.parametrize("field", ["startTime", "endTime"])
def test_f04_naive_query_time_rejected(client, field):
    resp = client.get(URL, params={field: "2026-07-01T00:00:00"}, headers=auth(READ_TOKEN))
    assert resp.status_code == 400
    body = resp.json()["error"]
    assert body["code"] in ("VALIDATION_ERROR", "BAD_REQUEST")
    assert any(item["field"] == field for item in body["details"])


def test_f04_aware_query_time_accepted(client):
    resp = client.get(
        URL,
        params={"startTime": "2026-07-01T00:00:00+08:00"},
        headers=auth(READ_TOKEN),
    )
    assert resp.status_code == 200


# ---------- F-05：非 UTC 偏移写入归一化为 UTC 回显（契约口径） ----------

def test_f05_non_utc_offset_normalized_to_utc(client):
    resp = client.post(
        URL,
        json=make_payload(occurredAt="2026-07-15T10:00:00+08:00"),
        headers=auth(WRITE_TOKEN),
    )
    assert resp.status_code == 201
    assert resp.json()["occurredAt"] == "2026-07-15T02:00:00Z"
