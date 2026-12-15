"""AC-13：所有非 2xx 响应统一错误结构。"""
from conftest import READ_TOKEN, WRITE_TOKEN, auth, make_payload

URL = "/api/v1/audit-records"


def assert_error_shape(response):
    body = response.json()
    assert "error" in body
    error = body["error"]
    assert isinstance(error.get("code"), str) and error["code"]
    assert isinstance(error.get("message"), str) and error["message"]


def test_ac13_unified_error_shape(client):
    responses = [
        client.post(
            URL,
            json={"occurredAt": make_payload()["occurredAt"]},
            headers=auth(WRITE_TOKEN),
        ),  # 400
        client.get(URL, headers={}),  # 401
        client.post(URL, json=make_payload(), headers=auth(READ_TOKEN)),  # 403
        client.get(
            f"{URL}/00000000-0000-0000-0000-000000000000",
            headers=auth(READ_TOKEN),
        ),  # 404
        client.delete(URL, headers=auth(WRITE_TOKEN)),  # 405
        client.post(
            URL,
            content="x",
            headers={**auth(WRITE_TOKEN), "Content-Type": "text/plain"},
        ),  # 415
    ]

    for response in responses:
        assert response.status_code >= 400
        assert_error_shape(response)
