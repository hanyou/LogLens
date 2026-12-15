"""AC-01/02/03/04/12：创建端点。"""
from conftest import WRITE_TOKEN, auth, make_payload

URL = "/api/v1/audit-records"


def test_ac01_create_success(client):
    payload = make_payload()
    response = client.post(URL, json=payload, headers=auth(WRITE_TOKEN))

    assert response.status_code == 201
    body = response.json()
    assert body["id"]
    assert body["recordedAt"]
    assert body["occurredAt"] == payload["occurredAt"]
    for key in (
        "actor", "action", "resourceType", "resourceId",
        "outcome", "severity", "source", "details",
    ):
        assert body[key] == payload[key], key


def test_ac02_missing_required_field(client):
    payload = make_payload()
    del payload["action"]

    response = client.post(URL, json=payload, headers=auth(WRITE_TOKEN))

    assert response.status_code == 400
    error = response.json()["error"]
    assert error["code"] == "VALIDATION_ERROR"
    assert any(item["field"] == "action" for item in error["details"])


def test_ac03_ignore_client_id(client):
    payload = make_payload(id="client-1", recordedAt="1999-01-01T00:00:00Z")

    response = client.post(URL, json=payload, headers=auth(WRITE_TOKEN))

    assert response.status_code == 201
    assert response.json()["id"] != "client-1"
    assert response.json()["recordedAt"] != "1999-01-01T00:00:00Z"


def test_ac04_invalid_enum(client):
    response = client.post(
        URL, json=make_payload(outcome="unknown"), headers=auth(WRITE_TOKEN)
    )

    assert response.status_code == 400
    error = response.json()["error"]
    assert error["code"] == "VALIDATION_ERROR"
    assert any(item.get("field") == "outcome" for item in error["details"])
    assert "outcome" in response.text.lower()


def test_ac12_non_json_content_type(client):
    response = client.post(
        URL,
        content='{"action": "LOGIN"}',
        headers={**auth(WRITE_TOKEN), "Content-Type": "text/plain"},
    )

    assert response.status_code == 415
    assert response.json()["error"]["code"] == "UNSUPPORTED_MEDIA_TYPE"
