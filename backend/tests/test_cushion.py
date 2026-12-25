import os
import sqlite3
import subprocess
import sys
from contextlib import closing
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import backend.api as api
from backend.auth import create_access_token
from backend.core.models import Account
from backend.storage import ScenarioStore


web = TestClient(api.app)
BALANCE = {"starting_balance": "250.75", "as_of": "2025-07-10"}


def _sign_in(email):
    user_id, key = api.store.create_user(email, "unused")
    return {"Authorization": f"Bearer {create_access_token(user_id, api.settings.auth_secret, key)}"}


@pytest.fixture
def owner(tmp_path, monkeypatch):
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "cushion.sqlite")))
    return _sign_in("owner@example.com")


@pytest.fixture
def plan(owner):
    account_id = web.post("/api/v1/accounts", headers=owner, json={"starting_balance": "100.00", "as_of": "2025-06-13"}).json()["id"]
    return f"/api/v1/accounts/{account_id}"


def _set(plan, headers, cushion):
    return web.put(f"{plan}/cushion", headers=headers, json={"cushion": cushion})


def test_a_cushion_starts_at_zero_and_is_kept_for_each_plan(owner, plan):
    other = f"/api/v1/accounts/{web.post('/api/v1/accounts', headers=owner, json=BALANCE).json()['id']}"
    account_id = int(plan.rsplit("/", 1)[1])
    assert web.get(plan, headers=owner).json() == {"id": account_id, "starting_balance": "100.00", "as_of": "2025-06-13", "cushion": "0", "day_complete": False}
    assert (_set(plan, owner, "120.50").status_code, _set(plan, owner, "120.50").json()) == (200, {"id": account_id})
    assert web.get(plan, headers=owner).json()["cushion"] == "120.50"
    assert web.get(other, headers=owner).json()["cushion"] == "0"


def test_a_new_balance_keeps_the_cushion(owner, plan):
    _set(plan, owner, "100.00")
    assert web.put(plan, headers=owner, json=BALANCE).status_code == 200
    assert web.get(plan, headers=owner).json() == {"id": int(plan.rsplit("/", 1)[1]), **BALANCE, "cushion": "100.00", "day_complete": False}


def test_a_cushion_does_not_change_the_projection(owner, plan):
    before = web.get(f"{plan}/projection", headers=owner).json()
    _set(plan, owner, "5000")
    assert web.get(f"{plan}/projection", headers=owner).json() == before


def test_only_the_owner_can_see_or_change_a_cushion(owner, plan):
    _set(plan, owner, "100.00")
    stranger = _sign_in("stranger@example.com")
    assert (web.get(plan).status_code, _set(plan, {}, "1").status_code) == (401, 401)
    assert (web.get(plan, headers=stranger).status_code, _set(plan, stranger, "1").status_code) == (404, 404)
    missing = "/api/v1/accounts/999"
    assert (web.get(missing, headers=owner).status_code, _set(missing, owner, "1").status_code) == (404, 404)
    assert web.get(plan, headers=owner).json()["cushion"] == "100.00"


@pytest.mark.parametrize("cushion", ["-1", "-0.01", "1.234", "lots", "", None, "NaN", "Infinity", "1E+999999", "1000000000000.00"])
def test_bad_cushions_are_refused(owner, plan, cushion):
    _set(plan, owner, "100.00")
    assert _set(plan, owner, cushion).status_code == 422
    assert web.put(f"{plan}/cushion", headers=owner, json={}).status_code == 422
    assert web.get(plan, headers=owner).json()["cushion"] == "100.00"


@pytest.mark.parametrize(("cushion", "saved"), [("0", "0"), ("-0.00", "0.00"), ("999999999999.99", "999999999999.99")])
def test_the_smallest_and_largest_cushions_are_accepted(owner, plan, cushion, saved):
    assert _set(plan, owner, cushion).status_code == 200
    assert web.get(plan, headers=owner).json()["cushion"] == saved


def test_the_cushion_is_exported_and_deleted_with_the_account(owner, plan):
    _set(plan, owner, "100.00")
    assert web.get(f"{plan}/export", headers=owner).json()["account"]["cushion"] == "100.00"
    assert web.delete(plan, headers=owner).status_code == 204
    assert web.get(plan, headers=owner).status_code == 401
    with api.store._connect() as connection:
        assert connection.exec_driver_sql("SELECT COUNT(*) FROM accounts").scalar_one() == 0


def _migrate(path, revision="head"):
    """In its own process, because Alembic changes this one's logging."""
    root = Path(api.__file__).parents[1]
    environment = {**os.environ, "DATABASE_URL": f"sqlite:///{path.as_posix()}"}
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", revision], cwd=root, env=environment, check=True, capture_output=True, timeout=60)


@pytest.mark.sqlite_only
@pytest.mark.parametrize("opened_first", [True, False])
def test_existing_plans_get_a_zero_cushion_and_keep_it_when_migrated_again(tmp_path, opened_first):
    path = tmp_path / "old.sqlite"
    _migrate(path, "20261215_0004")
    with closing(sqlite3.connect(path)) as connection, connection:
        connection.execute("INSERT INTO users (id, email, password_hash) VALUES (1, 'old@example.com', 'unused')")
        connection.execute("INSERT INTO accounts (id, user_id, starting_balance, as_of) VALUES (1, 1, '250.75', '2025-07-10')")
    if opened_first:  # The API adds the column itself.
        assert ScenarioStore(str(path)).get_account(1).cushion == 0
    _migrate(path)
    store = ScenarioStore(str(path))
    assert store.get_account(1, 1) == Account(Decimal("250.75"), date(2025, 7, 10), Decimal("0"))
    assert store.set_cushion(1, 1, Decimal("100.00"))
    _migrate(path)
    assert store.get_account(1, 1).cushion == 100
    with closing(sqlite3.connect(path)) as connection, connection:  # How the previous version adds a plan.
        connection.execute("INSERT INTO accounts (id, user_id, starting_balance, as_of) VALUES (2, 1, '5', '2025-07-10')")
    assert store.get_account(2, 1).cushion == 0
