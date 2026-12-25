from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import json
import sqlite3

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import StatementError

import backend.api as api
from backend.auth import auth_rate_limiter
from backend.core.models import Account
from backend.demo import sample_plan
from backend.storage import ScenarioStore

NOW = datetime.now(timezone.utc)
web = TestClient(api.app)


@pytest.fixture(autouse=True)
def store(tmp_path, monkeypatch):
    auth_rate_limiter.clear()
    store = ScenarioStore(str(tmp_path / "retention.sqlite"))
    monkeypatch.setattr(api, "store", store)
    yield store
    auth_rate_limiter.clear()


def _user(store, email, last_sign_in):
    user_id, _ = store.create_user(email, "hash")
    account_id = store.create_account(Account(Decimal("10"), date(2026, 1, 1)), user_id)
    with store._connect() as connection:
        connection.execute(text("UPDATE users SET last_sign_in_at = :at WHERE id = :id"), {"at": store._timestamp(last_sign_in) if last_sign_in else None, "id": user_id})
    return user_id, account_id


def test_only_users_unused_for_a_year_are_deleted(store):
    unused, unused_account = _user(store, "unused@example.com", NOW - timedelta(days=366))
    kept = [_user(store, "recent@example.com", NOW - timedelta(days=364)), _user(store, "unknown@example.com", None)]
    sample, _, _ = store.create_sample_user("sample@demo.invalid", NOW + timedelta(hours=1), *sample_plan(NOW.date()))

    api._delete_old_data()

    assert not store.user_exists(unused) and store.get_account(unused_account) is None
    assert all(store.user_exists(user) and store.get_account(account) for user, account in kept)
    assert store.user_exists(sample)


def test_users_without_a_recorded_sign_in_get_a_full_period(store):
    user_id, _ = _user(store, "unknown@example.com", None)
    assert store.delete_inactive_users(NOW - timedelta(days=365)) == 0
    assert store.delete_inactive_users(NOW - timedelta(minutes=1)) == 0
    assert store.delete_inactive_users(NOW + timedelta(days=366)) == 1
    assert not store.user_exists(user_id)


def test_cleanup_locks_out_a_simultaneous_sign_in(store, monkeypatch):
    user_id, _ = _user(store, "racing@example.com", NOW - timedelta(days=366))
    results = []

    def sign_in_during_cleanup(connection, query, params):
        rows = connection.execute(text(query), params).all()
        with ThreadPoolExecutor(1) as pool:
            attempt = pool.submit(store.record_sign_in, user_id)
            with pytest.raises(FutureTimeout):
                attempt.result(timeout=0.5)  # Blocked until the cleanup finishes.
            connection.execute(text("DELETE FROM accounts WHERE user_id = :id"), {"id": rows[0][0]})
            connection.execute(text("DELETE FROM users WHERE id = :id"), {"id": rows[0][0]})
            connection.commit()
            results.append(attempt.result(timeout=10))
        return [row[0] for row in rows]

    monkeypatch.setattr(ScenarioStore, "_delete_users", staticmethod(sign_in_during_cleanup))
    assert store.delete_inactive_users(NOW - timedelta(days=365)) == 1
    assert results == [False]


def test_database_errors_do_not_reveal_user_data(store):
    with pytest.raises(StatementError) as error:
        store.create_user("private@example.com", object())  # A value the database driver rejects.
    assert "private@example.com" not in str(error.value)


@pytest.mark.parametrize("field", ["email", "password"])
def test_rejected_requests_do_not_return_or_log_submitted_values(field, caplog):
    body = {"email": "private@example.com", "password": "private-password", field: "private-\ud800-value"}
    response = web.post("/api/v1/auth/register", content=json.dumps(body), headers={"Content-Type": "application/json"})
    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", field]
    assert "private" not in response.text + caplog.text


def test_registering_a_taken_email_at_the_same_moment_is_refused(store, monkeypatch):
    credentials = {"email": "taken@example.com", "password": "synthetic-password"}
    assert web.post("/api/v1/auth/register", json=credentials).status_code == 200
    monkeypatch.setattr(store, "get_user_by_email", lambda email: None)
    assert web.post("/api/v1/auth/register", json=credentials).status_code == 409


def test_signing_in_restarts_the_retention_period(store):
    credentials = {"email": "returning@example.com", "password": "synthetic-password"}
    assert web.post("/api/v1/auth/register", json=credentials).status_code == 200
    with store._connect() as connection:
        connection.execute(text("UPDATE users SET last_sign_in_at = '2020-01-01T00:00:00Z'"))
    assert web.post("/api/v1/auth/login", json={**credentials, "password": "wrong-password"}).status_code == 401
    assert store.delete_inactive_users(datetime(2019, 1, 1, tzinfo=timezone.utc)) == 0

    assert web.post("/api/v1/auth/login", json=credentials).status_code == 200
    assert store.delete_inactive_users(NOW - timedelta(days=1)) == 0


def test_sign_in_fails_if_the_user_was_just_deleted(store, monkeypatch):
    credentials = {"email": "racing@example.com", "password": "synthetic-password"}
    web.post("/api/v1/auth/register", json=credentials)
    monkeypatch.setattr(store, "record_sign_in", lambda user_id: False)
    assert web.post("/api/v1/auth/login", json=credentials).status_code == 401


@pytest.mark.sqlite_only
def test_existing_databases_start_the_period_at_upgrade(tmp_path):
    path = tmp_path / "old.sqlite"
    with sqlite3.connect(path) as connection:
        connection.execute("CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL)")
        connection.execute("INSERT INTO users (email, password_hash) VALUES ('old@example.com', 'hash')")
    store = ScenarioStore(str(path))
    assert store.delete_inactive_users(NOW - timedelta(minutes=1)) == 0
    assert store.delete_inactive_users(NOW + timedelta(days=366)) == 1
