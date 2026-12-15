"""AC-11：不可变性（PUT/PATCH/DELETE -> 405 + Allow: GET, POST）。"""
import pytest

from conftest import WRITE_TOKEN, auth, create_record

URL = "/api/v1/audit-records"


@pytest.mark.parametrize("method", ["put", "patch", "delete"])
@pytest.mark.parametrize("path_kind", ["collection", "item"])
def test_ac11_immutability(client, method, path_kind):
    created = create_record(client)
    path = URL if path_kind == "collection" else f"{URL}/{created['id']}"

    response = getattr(client, method)(path, headers=auth(WRITE_TOKEN))

    assert response.status_code == 405
    assert response.json()["error"]["code"] == "METHOD_NOT_ALLOWED"
    assert "GET" in response.headers["allow"]
    assert "POST" in response.headers["allow"]
