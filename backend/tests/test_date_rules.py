"""Weekend and holiday dates at the turn of the year, and moves for bills that cannot move. Synthetic data only."""

import os
import subprocess
import sys
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text

import backend.api as api
from backend.auth import create_access_token
from backend.core.business_days import federal_holidays, is_holiday, shift_business_day
from backend.core.models import Account, Bill, BillOccurrenceOverride, Flexibility, IncomeSource, RecurrenceRule, RecurrenceType
from backend.core.optimizer import optimize_schedule
from backend.core.projection import project
from backend.core.scheduling import allowed_bill_dates, can_move_to
from backend.storage import ScenarioStore
from backend.tests.conftest import POSTGRES


web = TestClient(api.app)


# The same cases as the table in tests/e2e/paid-early-table.spec.ts, which checks the website and phone app copies.
@pytest.mark.parametrize(("day", "direction", "expected"), [
    ("2027-12-31", -1, "2027-12-30"),  # The observed New Year's Day of 2028, back to Thursday.
    ("2027-12-31", 1, "2028-01-03"),  # And on to Monday.
    ("2028-01-01", -1, "2027-12-30"),  # A Saturday New Year's Day, back past its observed Friday.
    ("2028-01-01", 1, "2028-01-03"),
    ("2027-12-30", 1, "2027-12-30"),  # The day before is a business day.
    ("2021-12-31", -1, "2021-12-30"),
    ("2022-01-01", -1, "2021-12-30"),
    ("2032-12-31", -1, "2032-12-30"),
    ("2023-01-02", -1, "2022-12-30"),  # New Year's Day on a Sunday is observed on Monday, January 2.
    ("2022-12-31", 1, "2023-01-03"),
    ("2022-12-26", -1, "2022-12-23"),  # Christmas Day on a Sunday is observed on Monday the 26th.
    ("2027-01-01", 1, "2027-01-04"),
    ("2026-12-26", -1, "2026-12-24"),
])
def test_holidays_at_the_turn_of_the_year(day, direction, expected):
    assert shift_business_day(date.fromisoformat(day), direction) == date.fromisoformat(expected)


def test_an_observed_new_years_day_belongs_to_the_next_year():
    assert date(2027, 12, 31) in federal_holidays(2028)
    assert date(2027, 12, 31) not in federal_holidays(2027)
    assert is_holiday(date(2027, 12, 31)) and is_holiday(date(2023, 1, 2)) and not is_holiday(date(2027, 12, 30))
    # A suggestion never picks it either.
    flexible = Bill("Card", Decimal("50"), RecurrenceRule(RecurrenceType.ONCE, date(2027, 12, 15)), Flexibility.FLEXIBLE)
    assert allowed_bill_dates(flexible, date(2027, 12, 15))[-1] == date(2027, 12, 30)


def test_money_due_on_an_observed_new_years_day_comes_the_day_before():
    bill = Bill("Rent", Decimal("100"), RecurrenceRule(RecurrenceType.ONCE, date(2027, 12, 31)), Flexibility.FIXED, item_id=1)
    account = Account(Decimal("1000"), date(2027, 12, 20))
    pay = IncomeSource("Pay", Decimal("500"), RecurrenceRule(RecurrenceType.ONCE, date(2027, 12, 31)))
    posted = {(event.name, event.posted_date) for day in project(account, [pay], [bill], 30) for event in day.events}
    assert posted == {("Pay", date(2027, 12, 30)), ("Rent", date(2028, 1, 3))}


# Moves from a suggestion, with the bill as it is now.

DUE = date(2026, 12, 22)  # A Tuesday.


def _bill(flexibility, window=(None, None)):
    return Bill("Card", Decimal("100"), RecurrenceRule(RecurrenceType.ONCE, DUE), flexibility, Decimal("0"), *window, item_id=1)


def _posted(bill, *overrides):
    days = project(Account(Decimal("500"), date(2026, 12, 16)), [], [bill], 30, overrides)
    return [(event.posted_date, event.paid_early) for day in days for event in day.events]


def test_a_saved_move_does_nothing_for_a_bill_that_cannot_move():
    move = BillOccurrenceOverride("Card", DUE, date(2027, 1, 5), 1)
    assert _posted(_bill(Flexibility.FLEXIBLE), move) == [(date(2027, 1, 5), False)]
    assert _posted(_bill(Flexibility.FIXED), move) == [(DUE, False)]  # On its own date, by the rule.
    saturday = Bill("Card", Decimal("100"), RecurrenceRule(RecurrenceType.ONCE, date(2026, 12, 26)), Flexibility.FIXED, item_id=1)
    assert _posted(saturday, BillOccurrenceOverride("Card", date(2026, 12, 26), date(2026, 12, 30), 1)) == [(date(2026, 12, 28), False)]
    # A paid-early mark still counts: the person paid it.
    assert _posted(_bill(Flexibility.FIXED), BillOccurrenceOverride("Card", DUE, date(2026, 12, 18), 1, paid_early=True)) == [(date(2026, 12, 18), True)]


def test_a_saved_move_counts_for_a_bill_with_a_window_only_inside_it():
    window = _bill(Flexibility.WINDOW, (20, 24))
    assert _posted(window, BillOccurrenceOverride("Card", DUE, date(2026, 12, 24), 1)) == [(date(2026, 12, 24), False)]
    assert _posted(window, BillOccurrenceOverride("Card", DUE, date(2026, 12, 28), 1)) == [(DUE, False)]
    assert _posted(window, BillOccurrenceOverride("Card", DUE, date(2027, 1, 4), 1)) == [(DUE, False)]  # Another month.
    assert _posted(window, BillOccurrenceOverride("Card", DUE, date(2026, 12, 28), 1, paid_early=True)) == [(date(2026, 12, 28), True)]
    assert not can_move_to(_bill(Flexibility.WINDOW), DUE, date(2026, 12, 23))  # No window: only its own day.
    assert can_move_to(_bill(Flexibility.WINDOW, (20, 31)), date(2027, 2, 22), date(2027, 2, 28))  # The 31st is the last day.


def test_suggestions_ignore_a_stale_move_for_a_bill_that_cannot_move():
    account = Account(Decimal("50"), date(2026, 12, 16))
    stale = BillOccurrenceOverride("Card", DUE, date(2027, 1, 5), 1)
    assert optimize_schedule(account, [], [_bill(Flexibility.FIXED)], 30, (stale,)).moves == ()


# The API.


@pytest.fixture
def plan(tmp_path, monkeypatch):
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "date-rules.sqlite")))
    user_id, key = api.store.create_user("dates@example.com", "unused")
    web.headers["Authorization"] = f"Bearer {create_access_token(user_id, api.settings.auth_secret, key)}"
    account_id = web.post("/api/v1/accounts", json={"starting_balance": "500.00", "as_of": "2026-12-16"}).json()["id"]
    yield account_id, f"/api/v1/accounts/{account_id}"
    del web.headers["Authorization"]


CARD = {"name": "Card payment", "amount": "100.00", "recurrence": {"kind": "ONCE", "anchor": DUE.isoformat()}, "flexibility": "FLEXIBLE"}
CANNOT_MOVE = "This bill is set to be paid only on its date, so it cannot move. Change that first to move it."


def _move(path, bill_id, to, due=DUE):
    return web.post(f"{path}/overrides", json={"bill_id": bill_id, "occurrence_date": due.isoformat(), "new_date": to})


def _days(path):
    return [(day["date"], event["name"]) for day in web.get(f"{path}/projection", params={"horizon_days": 30}).json() for event in day["events"]]


def test_changing_a_moved_bill_to_cannot_move_counts_it_on_its_own_date(plan):
    _, path = plan
    bill_id = web.post(f"{path}/bills", json=CARD).json()["id"]
    assert _move(path, bill_id, "2027-01-05").status_code == 200
    assert _days(path) == [("2027-01-05", "Card payment")]
    assert web.put(f"{path}/bills/{bill_id}", json={**CARD, "flexibility": "FIXED"}).status_code == 200
    assert web.get(f"{path}/overrides").json() == []  # Its move is removed.
    assert _days(path) == [("2026-12-22", "Card payment")]


def test_a_move_saved_before_this_change_does_nothing_for_a_bill_that_cannot_move(plan):
    account_id, path = plan
    bill_id = web.post(f"{path}/bills", json={**CARD, "flexibility": "FIXED"}).json()["id"]
    api.store.create_override(account_id, bill_id, DUE, date(2027, 1, 5))  # As a row saved earlier would be.
    assert _days(path) == [("2026-12-22", "Card payment")]
    # Marking it paid is limited to the day it is counted, not the day of the old move.
    late = web.post(f"{path}/bills/{bill_id}/paid-early", json={"due_date": DUE.isoformat(), "paid_date": "2026-12-23"})
    assert late.status_code == 422


def test_a_bill_that_cannot_move_is_not_moved_but_can_be_marked_paid(plan):
    _, path = plan
    bill_id = web.post(f"{path}/bills", json={**CARD, "flexibility": "FIXED"}).json()["id"]
    refused = _move(path, bill_id, "2026-12-23")
    assert (refused.status_code, refused.json()) == (422, {"detail": CANNOT_MOVE})
    assert web.get(f"{path}/overrides").json() == []
    marked = web.post(f"{path}/bills/{bill_id}/paid-early", json={"due_date": DUE.isoformat(), "paid_date": "2026-12-18"})
    assert marked.status_code == 200
    assert _days(path) == [("2026-12-18", "Card payment")]
    # Changed to "cannot move" again, the mark stays.
    assert web.put(f"{path}/bills/{bill_id}", json={**CARD, "flexibility": "FIXED"}).status_code == 200
    assert [mark["paid_early"] for mark in web.get(f"{path}/overrides").json()] == [True]


def test_a_bill_with_a_window_moves_only_inside_it(plan):
    _, path = plan
    window = {**CARD, "flexibility": "WINDOW", "window_start": 18, "window_end": 28}
    bill_id = web.post(f"{path}/bills", json=window).json()["id"]
    refused = _move(path, bill_id, "2026-12-29")
    assert (refused.status_code, refused.json()) == (422, {"detail": "Pick a day between this bill's earliest and latest day in the same month."})
    assert _move(path, bill_id, "2026-12-28").status_code == 200
    # A narrower window that still has the day keeps the move, one without it removes it.
    assert web.put(f"{path}/bills/{bill_id}", json={**window, "window_start": 20}).status_code == 200
    assert len(web.get(f"{path}/overrides").json()) == 1
    assert web.put(f"{path}/bills/{bill_id}", json={**window, "window_end": 24}).status_code == 200
    assert web.get(f"{path}/overrides").json() == []
    assert _days(path) == [("2026-12-22", "Card payment")]


def test_income_cannot_be_moved(plan):
    _, path = plan
    income = {"name": "Pay", "amount": "500.00", "recurrence": {"kind": "ONCE", "anchor": "2026-12-26"}}
    income_id = web.post(f"{path}/incomes", json=income).json()["id"]
    refused = _move(path, income_id, "2026-12-29", date(2026, 12, 26))
    assert (refused.status_code, refused.json()) == (404, {"detail": "Bill not found"})
    assert _days(path) == [("2026-12-24", "Pay")]  # The business day before, past Christmas Day.


# The one-time cleanup of moves saved before this rule: alembic/versions/20270102_0010_remove_moves_bills_cannot_make.py.


def _database(tmp_path, request):
    """An empty database, in PostgreSQL when the tests use it."""
    return request.getfixturevalue("postgres_database")() if POSTGRES else f"sqlite:///{(tmp_path / 'old.sqlite').as_posix()}"


def _alembic(url, *command):
    """In its own process, because Alembic changes this one's logging."""
    subprocess.run([sys.executable, "-m", "alembic", *command], cwd=Path(api.__file__).parents[1], env={**os.environ, "DATABASE_URL": url}, check=True, capture_output=True, timeout=60)


def test_the_cleanup_removes_only_moves_a_bill_can_no_longer_make(tmp_path, request):
    url = _database(tmp_path, request)
    _alembic(url, "upgrade", "20261231_0009")
    bills = [  # id, account, flexibility, window start and end.
        (1, 1, "FIXED", None, None),
        (2, 1, "WINDOW", 18, 24),
        (3, 1, "FLEXIBLE", None, None),
        (4, 1, "WINDOW", None, None),  # No window: only its own day.
        (5, 1, "WINDOW", 20, 31),  # Past the end of February: up to the 28th.
        (6, 2, "FIXED", None, None),  # Another person's plan.
    ]
    moves = [  # id, account, bill, due, new date, paid early, kept.
        (1, 1, 1, "2026-12-22", "2027-01-05", 0, False),  # Cannot move.
        (2, 1, 1, "2027-01-22", "2027-01-18", 1, True),  # Paid early.
        (3, 1, 2, "2026-12-22", "2026-12-24", 0, True),  # Inside the window.
        (4, 1, 2, "2027-01-22", "2027-01-28", 0, False),  # After it.
        (5, 1, 2, "2027-02-22", "2027-03-01", 0, False),  # Another month.
        (6, 1, 2, "2027-03-22", "2027-03-28", 1, True),  # Paid early, outside the window.
        (7, 1, 3, "2026-12-22", "2027-01-05", 0, True),  # Can move.
        (8, 1, 4, "2026-12-22", "2026-12-22", 0, True),
        (9, 1, 4, "2027-01-22", "2027-01-23", 0, False),
        (10, 1, 5, "2027-02-22", "2027-02-28", 0, True),
        (11, 2, 6, "2026-12-22", "2027-01-05", 0, False),
        (12, 2, 6, "2027-01-22", "2027-01-20", 1, True),
    ]
    engine = create_engine(url)
    with engine.begin() as connection:
        for user in (1, 2):
            connection.execute(text("INSERT INTO users (id, email, password_hash, session_key) VALUES (:id, :email, 'unused', :key)"), {"id": user, "email": f"cleanup{user}@example.com", "key": f"key-{user}"})
            connection.execute(text("INSERT INTO accounts (id, user_id, starting_balance, as_of) VALUES (:id, :id, '500', '2026-12-16')"), {"id": user})
        for bill_id, account_id, flexibility, start, end in bills:
            connection.execute(text("""INSERT INTO items (id, account_id, kind, name, amount, variance_pct, recurrence_kind, recurrence_anchor, day_of_month, flexibility, window_start, window_end)
                VALUES (:id, :account_id, 'bill', :name, '100', '0', 'MONTHLY', '2026-12-22', 22, :flexibility, :start, :end)"""), {"id": bill_id, "account_id": account_id, "name": f"Bill {bill_id}", "flexibility": flexibility, "start": start, "end": end})
        connection.execute(text("INSERT INTO items (id, account_id, kind, name, amount, variance_pct, recurrence_kind, recurrence_anchor) VALUES (7, 1, 'income', 'Pay', '500', '0', 'ONCE', '2026-12-26')"))
        for move_id, account_id, bill_id, due, new, paid_early, _ in moves:
            connection.execute(text("INSERT INTO overrides (id, account_id, item_id, occurrence_date, new_date, paid_early) VALUES (:id, :account_id, :bill_id, :due, :new, :paid_early)"), {"id": move_id, "account_id": account_id, "bill_id": bill_id, "due": due, "new": new, "paid_early": paid_early})

    def saved():
        with engine.connect() as connection:
            return connection.execute(text("SELECT id, account_id, item_id, occurrence_date, new_date, paid_early FROM overrides ORDER BY id")).all()

    def counts():
        with engine.connect() as connection:
            return [connection.execute(text(f"SELECT COUNT(*) FROM {table}")).scalar_one() for table in ("users", "accounts", "items")]

    before = saved()
    _alembic(url, "upgrade", "head")
    kept = [move[:6] for move in moves if move[6]]
    assert [tuple(row) for row in saved()] == kept
    assert [tuple(row) for row in saved()] == [tuple(row) for row in before if row.id in {move[0] for move in kept}]
    assert counts() == [2, 2, 7]
    # Running it again removes nothing more.
    _alembic(url, "stamp", "20261231_0009")
    _alembic(url, "upgrade", "head")
    assert [tuple(row) for row in saved()] == kept
    # Going back leaves everything as it is.
    _alembic(url, "downgrade", "20261231_0009")
    assert [tuple(row) for row in saved()] == kept
    engine.dispose()
