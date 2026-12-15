"""AC-07/08/09：列表查询、分页、时间过滤与参数校验。"""
from conftest import READ_TOKEN, auth, create_record

URL = "/api/v1/audit-records"
READ = auth(READ_TOKEN)


def test_ac07_pagination(client):
    for _ in range(135):
        create_record(client)

    response = client.get(f"{URL}?page=2&pageSize=20", headers=READ)

    assert response.status_code == 200
    body = response.json()
    assert len(body["items"]) <= 20
    assert len(body["items"]) == 20
    assert body["pagination"] == {"page": 2, "pageSize": 20, "total": 135}


def test_ac08_time_filter(client):
    create_record(client, occurredAt="2026-06-15T10:00:00Z", action="JUNE")
    july = create_record(client, occurredAt="2026-07-15T10:00:00Z", action="JULY")
    create_record(client, occurredAt="2026-08-15T10:00:00Z", action="AUGUST")

    response = client.get(
        URL,
        params={
            "startTime": "2026-07-01T00:00:00Z",
            "endTime": "2026-07-31T23:59:59Z",
        },
        headers=READ,
    )

    assert response.status_code == 200
    items = response.json()["items"]
    assert len(items) == 1
    assert items[0]["id"] == july["id"]


def test_ac09_invalid_time_range(client):
    response = client.get(
        URL,
        params={
            "startTime": "2026-08-01T00:00:00Z",
            "endTime": "2026-07-01T00:00:00Z",
        },
        headers=READ,
    )

    assert response.status_code == 400
    assert response.json()["error"]["code"] in ("BAD_REQUEST", "VALIDATION_ERROR")


def test_page_size_truncation(client):
    create_record(client)

    response = client.get(URL, params={"pageSize": 500}, headers=READ)

    assert response.status_code == 200
    assert response.json()["pagination"]["pageSize"] == 100


def test_sort_whitelist(client):
    assert client.get(URL, params={"sortBy": "hack"}, headers=READ).status_code == 400
    assert client.get(URL, params={"sortOrder": "sideways"}, headers=READ).status_code == 400
