"""Signing out everywhere ends every sign-in for the user, and only for that user."""

from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

import backend.api as api
from backend.auth import familiar_networks
from backend.storage import ScenarioStore


web = TestClient(api.app)
PASSWORD = "synthetic password"
URL = "/api/v1/users/me/sign-out-everywhere"


@pytest.fixture(autouse=True)
def store(tmp_path, monkeypatch):
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "everywhere.sqlite")))
    return api.store


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _register(email: str) -> dict[str, str]:
    response = web.post("/api/v1/auth/register", json={"email": email, "password": PASSWORD})
    assert response.status_code == 200
    return _bearer(response.json()["access_token"])


def _login(email: str) -> dict[str, str]:
    response = web.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD})
    assert response.status_code == 200
    return _bearer(response.json()["access_token"])


def _signed_in(headers: dict[str, str]) -> int:
    return web.get("/api/v1/users/me", headers=headers).status_code


def test_every_sign_in_for_the_user_ends_and_others_are_untouched():
    first = _register("everywhere@example.com")
    second = _login("everywhere@example.com")  # Like a phone signed in as well.
    other = _register("someone-else@example.com")

    response = web.post(URL, headers=first)
    assert response.status_code == 204
    assert response.content == b""

    assert _signed_in(first) == 401
    assert _signed_in(second) == 401
    assert web.post(URL, headers=second).status_code == 401
    assert _signed_in(other) == 200
    assert _signed_in(_login("everywhere@example.com")) == 200


def test_it_needs_a_sign_in():
    assert web.post(URL).status_code == 401
    assert web.post(URL, headers=_bearer("not-a-token")).status_code == 401


def test_familiar_networks_are_forgotten(store):
    _register("networks@example.com")
    headers = _login("networks@example.com")
    user_id = int(store.get_user_by_email("networks@example.com")["id"])
    familiar_networks.add(user_id, "synthetic-network")
    assert familiar_networks.knows(user_id, "synthetic-network")

    assert web.post(URL, headers=headers).status_code == 204
    assert not familiar_networks.knows(user_id, "synthetic-network")


def test_a_sample_plan_can_sign_out_everywhere():
    demo = web.post("/api/v1/auth/demo", json={"as_of": datetime.now(timezone.utc).date().isoformat()}).json()
    headers = _bearer(demo["access_token"])
    assert web.post(URL, headers=headers).status_code == 204
    assert web.get(f"/api/v1/accounts/{demo['account_id']}/export", headers=headers).status_code == 401


def test_a_reset_link_sent_before_stops_working(store):
    from backend.auth import create_reset_token

    headers = _register("reset-before@example.com")
    user = store.get_user_by_email("reset-before@example.com")
    link = create_reset_token(int(user["id"]), api.settings.auth_secret, user["session_key"])

    assert web.post(URL, headers=headers).status_code == 204
    response = web.post("/api/v1/auth/password-reset/confirm", json={"token": link, "password": "another synthetic password"})
    assert response.status_code == 400
    assert _signed_in(_login("reset-before@example.com")) == 200  # The old password still works.
