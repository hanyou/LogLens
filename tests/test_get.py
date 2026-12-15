"""AC-05/06：单条查询端点。"""
import uuid

from conftest import READ_TOKEN, auth, create_record

URL = "/api/v1/audit-records"


def test_ac05_get_success(client):
    created = create_record(client)

    response = client.get(f"{URL}/{created['id']}", headers=auth(READ_TOKEN))

    assert response.status_code == 200
    body = response.json()
    assert body["id"] == created["id"]
    for key in (
        "occurredAt", "recordedAt", "actor", "action",
        "resourceType", "outcome", "severity",
    ):
        assert key in body


def test_ac06_get_not_found(client):
    missing_id = str(uuid.uuid4())

    response = client.get(f"{URL}/{missing_id}", headers=auth(READ_TOKEN))

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "NOT_FOUND"


def test_get_invalid_uuid_format(client):
    response = client.get(f"{URL}/not-a-uuid", headers=auth(READ_TOKEN))

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"
