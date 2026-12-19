"""Only for PostgreSQL. CI also runs every other test there, except those for old SQLite files."""

from datetime import date
from decimal import Decimal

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
    assert store.token_version(1) == 3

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
