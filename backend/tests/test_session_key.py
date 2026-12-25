"""Tokens carry a random per-user key, so a reused account number can never match an older sign-in."""

from contextlib import closing
from dataclasses import replace
from datetime import date
import hashlib
import importlib.util
import os
from pathlib import Path
import secrets
import sqlite3
import subprocess
import sys

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import make_url, text

import backend.api as api
import backend.auth as auth
from backend.storage import ScenarioStore


web = TestClient(api.app)
PASSWORD = "synthetic password"
START = {"starting_balance": "1", "as_of": "2025-01-01"}


@pytest.fixture(autouse=True)
def store(tmp_path, monkeypatch):
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "keys.sqlite")))
    return api.store


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _register(email: str) -> dict[str, str]:
    response = web.post("/api/v1/auth/register", json={"email": email, "password": PASSWORD})
    assert response.status_code == 200
    return _bearer(response.json()["access_token"])


def _next_user_number_is(store: ScenarioStore, user_id: int) -> None:
    """Like a database restored from before the number was used, with its counter not moved ahead."""
    with store._connect() as connection:
        if connection.dialect.name == "postgresql":
            connection.execute(text("SELECT setval(pg_get_serial_sequence('users', 'id'), :user_id, false)"), {"user_id": user_id})
        else:
            connection.execute(text("UPDATE sqlite_sequence SET seq = :seq WHERE name = 'users'"), {"seq": user_id - 1})


def test_a_new_user_with_a_reused_number_cannot_be_reached_with_the_old_users_sign_in(store):
    old = _register("first@example.com")
    old_id = int(store.get_user_by_email("first@example.com")["id"])
    assert web.post("/api/v1/accounts", json=START, headers=old).status_code == 200
    assert web.delete("/api/v1/users/me", headers=old).status_code == 204

    _next_user_number_is(store, old_id)
    new = _register("second@example.com")
    assert int(store.get_user_by_email("second@example.com")["id"]) == old_id
    account_id = web.post("/api/v1/accounts", json=START, headers=new).json()["id"]

    assert web.get(f"/api/v1/accounts/{account_id}/export", headers=old).status_code == 401
    assert web.get("/api/v1/users/me", headers=old).status_code == 401
    assert web.post("/api/v1/accounts", json=START, headers=old).status_code == 401
    assert web.get(f"/api/v1/accounts/{account_id}/export", headers=new).status_code == 200


def test_every_user_gets_a_different_random_key(store):
    keys = [store.create_user(f"person{number}@example.com", "unused").session_key for number in range(5)]
    keys.append(store.create_sample_user("sample@demo.invalid", api.datetime.now(api.timezone.utc), *api.sample_plan(date(2025, 1, 1)))[2])
    assert len(set(keys)) == len(keys)
    assert all(len(key) >= 16 for key in keys)
    assert store.create_user("person0@example.com", "unused") is None


def test_tokens_from_register_sign_up_and_the_sample_plan_work_at_once(tmp_path, monkeypatch):
    assert web.post("/api/v1/accounts", json=START, headers=_register("registered@example.com")).status_code == 200

    outbox = tmp_path / "outbox.jsonl"
    outbox.touch()
    monkeypatch.setattr(api, "settings", replace(api.settings, email_outbox=str(outbox), resend_api_key=None, verify_email=True))
    link = auth.create_sign_up_token("confirmed@example.com", api.settings.auth_secret)
    confirmed = web.post("/api/v1/auth/sign-up/confirm", json={"token": link, "password": PASSWORD})
    assert web.post("/api/v1/accounts", json=START, headers=_bearer(confirmed.json()["access_token"])).status_code == 200

    demo = web.post("/api/v1/auth/demo", json={"as_of": api.datetime.now(api.timezone.utc).date().isoformat()}).json()
    assert web.get(f"/api/v1/accounts/{demo['account_id']}/export", headers=_bearer(demo["access_token"])).status_code == 200


def test_a_sign_in_carries_the_saved_key_and_no_version(store):
    _register("signed-in@example.com")
    token = web.post("/api/v1/auth/login", json={"email": "signed-in@example.com", "password": PASSWORD}).json()["access_token"]
    claims = auth.jwt.decode(token, api.settings.auth_secret, algorithms=["HS256"])
    assert claims["key"] == store.session_key(int(claims["sub"]))
    assert "ver" not in claims


def test_ending_sessions_for_a_user_who_does_not_exist_changes_nothing(store):
    user_id, key = store.create_user("kept@example.com", "unused")
    assert not store.end_sessions(user_id + 1)
    assert store.session_key(user_id) == key
    assert store.end_sessions(user_id)
    assert store.session_key(user_id) != key


def test_the_secret_is_logged_only_as_a_short_fingerprint(monkeypatch, caplog):
    secret = secrets.token_hex(24)
    monkeypatch.setattr(api, "settings", replace(api.settings, auth_secret=secret))
    with caplog.at_level("INFO", logger="cashflow"):
        with TestClient(api.app):
            pass
    fingerprint = hashlib.sha256(secret.encode()).hexdigest()[:8]
    assert [record.getMessage() for record in caplog.records if "fingerprint" in record.getMessage()] == [f"auth secret fingerprint={fingerprint}"]
    assert secret not in caplog.text
    assert auth.secret_fingerprint(secret) != auth.secret_fingerprint(secrets.token_hex(24))


def _migrate(path: Path, revision: str = "head") -> None:
    """In its own process, because Alembic changes this one's logging."""
    environment = {**os.environ, "DATABASE_URL": f"sqlite:///{path.as_posix()}"}
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", revision], cwd=Path(api.__file__).parents[1], env=environment, check=True, capture_output=True, timeout=60)


def _keys(path: Path) -> list[str]:
    with closing(sqlite3.connect(path)) as connection:
        return [row[0] for row in connection.execute("SELECT session_key FROM users ORDER BY id")]


@pytest.mark.sqlite_only
@pytest.mark.parametrize("opened_first", [True, False])
def test_existing_users_get_different_keys_and_keep_them_when_migrated_again(tmp_path, monkeypatch, opened_first):
    path = tmp_path / "old.sqlite"
    _migrate(path, "20261216_0006")
    with closing(sqlite3.connect(path)) as connection, connection:
        for number in range(3):
            connection.execute("INSERT INTO users (email, password_hash, token_version) VALUES (?, ?, 2)", (f"old{number}@example.com", auth.hash_password(PASSWORD)))
    if opened_first:  # The API adds the column itself.
        ScenarioStore(str(path))
    _migrate(path)
    keys = _keys(path)
    assert len(set(keys)) == 3 and all(keys)
    _migrate(path)
    ScenarioStore(str(path))
    assert _keys(path) == keys

    monkeypatch.setattr(api, "store", ScenarioStore(str(path)))
    token = web.post("/api/v1/auth/login", json={"email": "old1@example.com", "password": PASSWORD}).json()["access_token"]
    assert web.post("/api/v1/accounts", json=START, headers=_bearer(token)).status_code == 200


@pytest.mark.sqlite_only
def test_an_older_sqlite_file_gets_keys_when_the_api_opens_it(tmp_path):
    path = tmp_path / "older.sqlite"
    with closing(sqlite3.connect(path)) as connection, connection:
        connection.execute("CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL)")
        connection.executemany("INSERT INTO users (email, password_hash) VALUES (?, 'hash')", [(f"older{number}@example.com",) for number in range(3)])
    store = ScenarioStore(str(path))
    keys = [store.session_key(user_id) for user_id in (1, 2, 3)]
    assert len(set(keys)) == 3 and all(keys)
    ScenarioStore(str(path))
    assert [store.session_key(user_id) for user_id in (1, 2, 3)] == keys


SCRIPT = Path(api.__file__).parents[1] / "scripts" / "end_all_sessions.py"


def _script(environment: dict, *arguments: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(SCRIPT), *arguments], env=environment, capture_output=True, text=True, timeout=60)


def _without_database_url(**extra: str) -> dict:
    return {key: value for key, value in os.environ.items() if key != "DATABASE_URL"} | extra


def _token_versions(store: ScenarioStore, *user_ids: int) -> list[int]:
    with store._connect() as connection:
        return [connection.execute(text("SELECT token_version FROM users WHERE id = :id"), {"id": user_id}).scalar_one() for user_id in user_ids]


def test_every_key_change_also_raises_the_version_the_previous_api_checks(store):
    """So after a rollback, the previous version of the API also refuses sign-ins that were ended."""
    user_id, key = store.create_user("versions@example.com", "hash")
    assert _token_versions(store, user_id) == [0]
    assert store.reset_password(user_id, key, "new hash")
    assert _token_versions(store, user_id) == [1]
    assert not store.reset_password(user_id, key, "another hash")  # An old key changes nothing.
    assert _token_versions(store, user_id) == [1]
    assert store.end_sessions(user_id)
    assert _token_versions(store, user_id) == [2]


def test_the_script_signs_everyone_out_and_can_cancel_passwords(tmp_path):
    path = tmp_path / "script.sqlite"
    store = ScenarioStore(str(path))
    (first, first_key), (second, second_key) = (store.create_user(f"script{number}@example.com", "hash") for number in range(2))
    sample, _, sample_key = store.create_sample_user("sample@demo.invalid", api.datetime.now(api.timezone.utc), *api.sample_plan(date(2025, 1, 1)))
    url = ScenarioStore._url_for(str(path))  # The PostgreSQL database standing in for this file, when the tests use PostgreSQL.
    environment = _without_database_url(DATABASE_URL=url)

    refused = _script(environment)
    assert refused.returncode != 0 and "--confirm" in refused.stderr and store.session_key(first) == first_key

    done = _script(environment, "--cancel-passwords", "--confirm")
    assert done.returncode == 0, done.stderr
    target, *counts = done.stdout.splitlines()
    parsed = make_url(url)
    port = f":{parsed.port}" if parsed.port else ""
    assert target == "Target: " + (f"SQLite file {path.as_posix()}" if url.startswith("sqlite") else f"postgresql database {parsed.database} on {parsed.host}{port}")
    assert not parsed.password or parsed.password not in done.stdout
    assert counts == ["2 passwords cancelled", "3 users signed out"]
    keys = [store.session_key(user_id) for user_id in (first, second, sample)]
    assert all(keys) and len(set(keys)) == 3 and not set(keys) & {first_key, second_key, sample_key}
    assert _token_versions(store, first, second, sample) == [1, 1, 1]
    assert store.get_user_by_email("script0@example.com")["password_hash"] == ""


def test_the_script_needs_a_database_url_unless_told_to_use_the_local_file(tmp_path):
    path = tmp_path / "local.sqlite"
    refused = _script(_without_database_url(DATABASE_PATH=str(path)), "--confirm")
    assert refused.returncode != 0 and "DATABASE_URL" in refused.stderr
    assert refused.stdout == "" and not path.exists()  # Nothing was opened, let alone changed.

    with closing(sqlite3.connect(path)) as connection, connection:
        connection.execute("CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL)")
        connection.execute("INSERT INTO users (email, password_hash) VALUES ('local@example.com', 'hash')")
    local = _script(_without_database_url(DATABASE_PATH=str(path)), "--local", "--confirm")
    assert local.returncode == 0, local.stderr
    assert local.stdout.splitlines() == [f"Target: SQLite file {path.as_posix()}", "1 users signed out"]
    with closing(sqlite3.connect(path)) as connection:
        assert connection.execute("SELECT token_version, length(session_key) > 0 FROM users").fetchone() == (1, 1)


def test_the_script_names_its_target_without_credentials():
    spec = importlib.util.spec_from_file_location("end_all_sessions", SCRIPT)
    script = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(script)
    url = "postgresql+psycopg://synthetic-operator:synthetic-pass-123@db.example.com:6543/cashflow_copy?sslmode=require&password=other-synthetic"
    described = script.describe_target(url)
    assert described == "postgresql database cashflow_copy on db.example.com:6543"
    for secret in ("synthetic-operator", "synthetic-pass-123", "other-synthetic", "sslmode"):
        assert secret not in described
    assert script.describe_target("postgresql://synthetic-operator@/cashflow") == "postgresql database cashflow on the local socket"
    assert script.describe_target("copy.sqlite") == "SQLite file copy.sqlite"
