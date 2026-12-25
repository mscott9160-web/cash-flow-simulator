"""Only for PostgreSQL. CI also runs every other test there, except those for old SQLite files."""

from datetime import date
from decimal import Decimal
import os
from pathlib import Path
import subprocess
import sys

import pytest
from sqlalchemy import create_engine, text

from backend.core.models import Account
from backend.storage import ScenarioStore
from backend.tests.conftest import POSTGRES, migrate


pytestmark = pytest.mark.skipif(not POSTGRES, reason="Needs TEST_POSTGRES_URL")


def _run(url, *statements):
    engine = create_engine(url)
    with engine.begin() as connection:
        for statement in statements:
            connection.execute(text(statement))
    engine.dispose()


def test_the_other_tests_use_postgres(tmp_path):
    assert ScenarioStore(str(tmp_path / "any.sqlite"))._get_engine().dialect.name == "postgresql"


def test_upgrading_one_version_at_a_time_keeps_every_plan(postgres_database):
    url = postgres_database()
    migrate(url, "20260816_0001")
    _run(
        url,
        "INSERT INTO users (email, password_hash) VALUES ('old@example.com', 'hash')",
        "INSERT INTO accounts (user_id, starting_balance, as_of) VALUES (1, '250.75', '2026-12-28')",
        """INSERT INTO items (account_id, kind, name, amount, variance_pct, recurrence_kind, recurrence_anchor, flexibility)
            VALUES (1, 'bill', 'Rent', '700', '0', 'MONTHLY', '2026-12-28', 'FLEXIBLE')""",
        "INSERT INTO overrides (account_id, item_id, occurrence_date, new_date) VALUES (1, 1, '2026-12-28', '2026-12-30')",
    )
    for revision in ("20261214_0002", "20261214_0003", "20261215_0004", "20261216_0005"):
        migrate(url, revision)
    engine = create_engine(url)
    with engine.connect() as connection:
        user = connection.execute(text("SELECT last_sign_in_at, token_version FROM users")).one()
    engine.dispose()
    assert user.last_sign_in_at is not None  # Or cleanup would have no date to count from.
    assert user.token_version == 0
    _run(url, "UPDATE accounts SET cushion = '40'", "UPDATE users SET token_version = 3")
    migrate(url)

    store = ScenarioStore(url)
    assert store.get_account(1, 1) == Account(Decimal("250.75"), date(2026, 12, 28), Decimal(40))
    assert [bill.name for bill in store.get_items(1, "bill")] == ["Rent"]
    assert [move.new_date for move in store.get_core_overrides(1)] == [date(2026, 12, 30)]
    assert store.session_key(1)

    # How the version before day_complete adds a plan.
    _run(url, "INSERT INTO accounts (user_id, starting_balance, as_of, cushion) VALUES (1, '5', '2026-12-28', '0')")
    assert store.get_account(2).day_complete is False
    assert store.update_account(1, 1, Account(Decimal(5), date(2026, 12, 28), day_complete=True))
    migrate(url)  # Every start of the container does this.
    assert store.get_account(1).day_complete is True

    store.delete_user(1)
    with store._connect() as connection:
        for table in ("users", "accounts", "items", "overrides"):
            assert connection.execute(text(f"SELECT COUNT(*) FROM {table}")).scalar_one() == 0
    store._get_engine().dispose()


def test_existing_users_get_different_required_keys_and_keep_them_when_migrated_again(postgres_database):
    url = postgres_database()
    migrate(url, "20261216_0006")
    _run(url, *(f"INSERT INTO users (email, password_hash) VALUES ('old{number}@example.com', 'hash')" for number in range(3)))
    migrate(url)
    engine = create_engine(url)

    def keys():
        with engine.connect() as connection:
            return [row.session_key for row in connection.execute(text("SELECT session_key FROM users ORDER BY id"))]

    first = keys()
    assert len(set(first)) == 3 and all(first)
    column = "SELECT is_nullable, column_default FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'session_key'"
    with engine.connect() as connection:
        nullable, default = connection.execute(text(column)).one()
    assert nullable == "NO" and "gen_random_uuid()" in default
    # As if the upgrade had stopped after the column was added, so it runs again.
    root = Path(__file__).parents[2]
    alembic = {"cwd": root, "env": {**os.environ, "DATABASE_URL": url}, "check": True, "capture_output": True, "timeout": 60}
    subprocess.run([sys.executable, "-m", "alembic", "stamp", "20261216_0006"], **alembic)
    migrate(url)
    ScenarioStore(url)._get_engine().dispose()
    assert keys() == first
    with engine.connect() as connection:
        assert "gen_random_uuid()" in connection.execute(text(column)).one().column_default

    # How the previous version of the API adds a user, if the app is rolled back and the migration is not.
    _run(url, *(f"INSERT INTO users (email, password_hash) VALUES ('rolled-back{number}@example.com', 'hash')" for number in range(2)))
    added = keys()[3:]
    assert len(set(added)) == 2 and all(added) and not set(added) & set(first)

    subprocess.run([sys.executable, "-m", "alembic", "downgrade", "20261216_0006"], **alembic)
    with engine.connect() as connection:
        assert connection.execute(text(column)).first() is None
        assert connection.execute(text("SELECT COUNT(*) FROM users")).scalar_one() == 5
    engine.dispose()
