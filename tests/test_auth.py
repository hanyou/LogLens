"""AC-10：认证与授权。"""
import pytest

from conftest import READ_TOKEN, WRITE_TOKEN, auth, make_payload

URL = "/api/v1/audit-records"


@pytest.mark.parametrize(
    "method,path,kwargs",
    [
        ("get", URL, {}),
        ("get", f"{URL}/00000000-0000-0000-0000-000000000000", {}),
        ("post", URL, {"json": make_payload()}),
    ],
)
def test_ac10_no_credentials(client, method, path, kwargs):
    response = getattr(client, method)(path, **kwargs)

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "UNAUTHORIZED"


def test_ac10_read_token_cannot_write(client):
    response = client.post(URL, json=make_payload(), headers=auth(READ_TOKEN))

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "FORBIDDEN"


def test_write_token_can_read(client):
    response = client.get(URL, headers=auth(WRITE_TOKEN))

    assert response.status_code == 200
