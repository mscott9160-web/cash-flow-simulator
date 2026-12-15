from fastapi.testclient import TestClient
from dataclasses import replace

import backend.api as api
from backend.api import app
from backend.auth import AuthRateLimiter, auth_rate_limiter, hash_password, verify_password
from backend.storage import ScenarioStore


client = TestClient(app)


def _register(email: str, password: str) -> str:
    response = client.post("/api/v1/auth/register", json={"email": email, "password": password})
    assert response.status_code == 200
    return response.json()["access_token"]


def _reset_auth_rate_limit() -> None:
    auth_rate_limiter.clear()


def test_registration_and_login_return_bearer_token(tmp_path, monkeypatch):
    _reset_auth_rate_limit()
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "auth.sqlite")))

    token = _register("User@Example.com", "correct horse")
    login = client.post("/api/v1/auth/login", json={"email": "user@example.com", "password": "correct horse"})

    assert len(token) > 20
    assert login.status_code == 200
    assert login.json()["token_type"] == "bearer"
    assert login.json()["access_token"]


def test_protected_route_rejects_missing_bearer_token(tmp_path, monkeypatch):
    _reset_auth_rate_limit()
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "protected.sqlite")))

    response = client.post("/api/v1/accounts", json={"starting_balance": "0", "as_of": "2025-01-01"})

    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"


def test_same_user_can_access_account_and_other_user_gets_not_found(tmp_path, monkeypatch):
    _reset_auth_rate_limit()
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "ownership.sqlite")))
    first_token = _register("first@example.com", "first password")
    second_token = _register("second@example.com", "second password")

    created = client.post(
        "/api/v1/accounts",
        headers={"Authorization": f"Bearer {first_token}"},
        json={"starting_balance": "10", "as_of": "2025-01-01"},
    )
    account_id = created.json()["id"]
    same_user = client.get(f"/api/v1/accounts/{account_id}/projection", headers={"Authorization": f"Bearer {first_token}"})
    other_user = client.get(f"/api/v1/accounts/{account_id}/projection", headers={"Authorization": f"Bearer {second_token}"})

    assert same_user.status_code == 200
    assert other_user.status_code == 404


def test_login_rejects_bad_password_without_exposing_password_data(tmp_path, monkeypatch):
    _reset_auth_rate_limit()
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "bad-password.sqlite")))
    _register("user@example.com", "correct password")

    response = client.post("/api/v1/auth/login", json={"email": "user@example.com", "password": "wrong password"})

    assert response.status_code == 401
    assert "password_hash" not in response.text
    assert "correct password" not in response.text


def test_auth_rate_limit_applies_per_action_and_ip(tmp_path, monkeypatch):
    _reset_auth_rate_limit()
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "rate-limit.sqlite")))
    monkeypatch.setattr(api, "settings", replace(api.settings, auth_rate_limit_max_attempts=2, auth_rate_limit_window_seconds=60))

    for _ in range(2):
        assert client.post("/api/v1/auth/login", json={"email": "unknown@example.com", "password": "wrong password"}).status_code == 401
    limited = client.post("/api/v1/auth/login", json={"email": "unknown@example.com", "password": "wrong password"})

    assert limited.status_code == 429
    assert limited.headers["retry-after"] == "60"
    assert client.post("/api/v1/auth/register", json={"email": "new@example.com", "password": "correct password"}).status_code == 200


def _attempt_logins(web, header, values):
    credentials = {"email": "nobody@example.com", "password": "synthetic-password"}
    return [web.post("/api/v1/auth/login", json=credentials, headers={header: value}).status_code for value in values]


def test_rate_limit_separates_visitors_behind_a_proxy(tmp_path, monkeypatch):
    _reset_auth_rate_limit()
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "proxy-limit.sqlite")))
    monkeypatch.setattr(api, "settings", replace(api.settings, auth_rate_limit_max_attempts=2, client_ip_header="CF-Connecting-IP"))
    web = TestClient(api.app)

    assert _attempt_logins(web, "CF-Connecting-IP", ["203.0.113.1"] * 3) == [401, 401, 429]
    assert _attempt_logins(web, "CF-Connecting-IP", ["203.0.113.2"]) == [401]
    # Addresses in one IPv6 /64 belong to the same visitor; the next /64 does not.
    assert _attempt_logins(web, "CF-Connecting-IP", ["2001:db8::1", "2001:db8::2", "2001:db8::3", "2001:db8:0:1::1"]) == [401, 401, 429, 401]
    _reset_auth_rate_limit()


def test_rate_limit_ignores_ip_headers_unless_configured(tmp_path, monkeypatch):
    _reset_auth_rate_limit()
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "untrusted-header.sqlite")))
    monkeypatch.setattr(api, "settings", replace(api.settings, auth_rate_limit_max_attempts=2, client_ip_header=None))
    web = TestClient(api.app)

    assert _attempt_logins(web, "CF-Connecting-IP", ["203.0.113.1", "203.0.113.2", "203.0.113.3"]) == [401, 401, 429]
    _reset_auth_rate_limit()


def test_rate_limit_handles_unusable_and_mapped_addresses(tmp_path, monkeypatch):
    _reset_auth_rate_limit()
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "odd-addresses.sqlite")))
    monkeypatch.setattr(api, "settings", replace(api.settings, auth_rate_limit_max_attempts=2, client_ip_header="CF-Connecting-IP"))
    web = TestClient(api.app)

    # Unusable values share the connection's limit instead of each getting a fresh one.
    assert _attempt_logins(web, "CF-Connecting-IP", ["", "not-an-ip", "203.0.113.1, 203.0.113.2"]) == [401, 401, 429]
    assert _attempt_logins(web, "CF-Connecting-IP", ["203.0.113.7", "::ffff:203.0.113.7", "203.0.113.7", "::ffff:203.0.113.8"]) == [401, 401, 429, 401]
    _reset_auth_rate_limit()


def test_rate_limiter_memory_is_bounded_by_dropping_the_least_recent_visitor(monkeypatch):
    limiter = AuthRateLimiter()
    monkeypatch.setattr(limiter, "MAX_TRACKED", 2)
    assert limiter.allow("a", "login", 1, 60) and limiter.allow("b", "login", 1, 60)
    assert not limiter.allow("a", "login", 1, 60)
    assert limiter.allow("c", "login", 1, 60)
    assert set(limiter._attempts) == {("a", "login"), ("c", "login")}
    assert not limiter.allow("a", "login", 1, 60)


def test_passwords_saved_by_the_previous_library_still_work():
    """These hashes of synthetic passwords were made with passlib and bcrypt 4.0."""
    short = "$2b$12$8fvc.Bo3hKDgxYK1BriptO03LieY4F09IwI27y7pRfwMJarZLXwpq"
    long = "$2b$12$o7x8MPo1qpB8l4geooy54e/ropatMhnlpFYog1TYRCc8Kb6IO4MTy"
    assert verify_password("synthetic password", short) and not verify_password("another password", short)
    assert verify_password("é" * 60, long) and not verify_password("e" * 60, long)


def test_a_password_longer_than_bcrypt_allows_can_be_saved():
    assert verify_password("é" * 60, hash_password("é" * 60))
