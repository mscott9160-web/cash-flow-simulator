"""Marking one payment of a bill as paid early. Synthetic data only."""

import os
import sqlite3
import subprocess
import sys
from contextlib import closing
from datetime import date, timedelta
from decimal import Decimal
from io import BytesIO
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook

import backend.api as api
from backend.auth import create_access_token
from backend.core.models import Account, Bill, BillOccurrenceOverride, Flexibility, IncomeSource, RecurrenceRule, RecurrenceType
from backend.core.optimizer import optimize_schedule
from backend.core.projection import project
from backend.storage import ScenarioStore


web = TestClient(api.app)
BALANCE_DATE = date(2026, 12, 30)
DUE = date(2027, 1, 5)
NEXT_DUE = date(2027, 2, 5)
HORIZON = 45
RENT = Bill("Rent", Decimal("100"), RecurrenceRule(RecurrenceType.MONTHLY, DUE, 5), Flexibility.FIXED, item_id=7)


def _paid(on: date, due: date = DUE) -> BillOccurrenceOverride:
    return BillOccurrenceOverride("Rent", due, on, 7, paid_early=True)


def _by_day(days):
    return {day.date: day for day in days}


# The projection itself.


def test_paid_before_the_balance_date_leaves_the_payment_out():
    account = Account(Decimal("1000"), BALANCE_DATE)
    before = _by_day(project(account, [], [RENT], HORIZON))
    after = _by_day(project(account, [], [RENT], HORIZON, (_paid(date(2026, 12, 28)),)))
    assert [event.name for event in before[DUE].events] == ["Rent"]
    assert after[DUE].events == ()
    assert [(event.source_date, event.paid_early) for event in after[NEXT_DUE].events] == [(NEXT_DUE, False)]
    for day, projected in after.items():
        assert projected.closing_balance - before[day].closing_balance == (Decimal("100") if day >= DUE else 0)


def test_paid_between_the_balance_date_and_the_due_date_moves_and_is_tagged():
    account = Account(Decimal("1000"), BALANCE_DATE)
    paid_on = date(2027, 1, 2)
    after = _by_day(project(account, [], [RENT], HORIZON, (_paid(paid_on),)))
    [event] = after[paid_on].events
    assert (event.name, event.amount, event.source_date, event.posted_date, event.paid_early) == ("Rent", Decimal("-100"), DUE, paid_on, True)
    assert after[DUE].events == ()
    assert after[DUE].closing_balance == Decimal("900")


@pytest.mark.parametrize(("complete", "counted"), [(False, True), (True, False)])
def test_paid_on_the_balance_date_counts_only_if_the_day_is_not_complete(complete, counted):
    account = Account(Decimal("1000"), BALANCE_DATE, day_complete=complete)
    days = project(account, [], [RENT], HORIZON, (_paid(BALANCE_DATE),))
    assert [event.paid_early for event in days[0].events] == ([True] if counted else [])
    assert [event.posted_date for day in days for event in day.events if event.source_date == DUE] == ([BALANCE_DATE] if counted else [])


def test_suggestions_never_move_a_payment_that_was_paid():
    flexible = Bill("Card", Decimal("500"), RecurrenceRule(RecurrenceType.ONCE, date(2027, 1, 4)), Flexibility.FLEXIBLE, item_id=8)
    pay = IncomeSource("Pay", Decimal("600"), RecurrenceRule(RecurrenceType.ONCE, date(2027, 1, 8)))
    account = Account(Decimal("100"), BALANCE_DATE)
    paid = BillOccurrenceOverride("Card", date(2027, 1, 4), date(2027, 1, 3), 8, paid_early=True)
    assert optimize_schedule(account, [pay], [flexible], 20).moves  # Without the mark, it would move.
    assert optimize_schedule(account, [pay], [flexible], 20, (paid,)).moves == ()


# The API.


def _sign_in(email: str) -> dict[str, str]:
    user_id, key = api.store.create_user(email, "unused")
    return {"Authorization": f"Bearer {create_access_token(user_id, api.settings.auth_secret, key)}"}


@pytest.fixture
def plan(tmp_path, monkeypatch):
    """A plan with a monthly rent due on the 5th and a balance from December 30."""
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "paid-early.sqlite")))
    web.headers.update(_sign_in("owner@example.com"))
    account = f"/api/v1/accounts/{web.post('/api/v1/accounts', json={'starting_balance': '1000', 'as_of': BALANCE_DATE.isoformat()}).json()['id']}"
    rent = {"name": "Rent", "amount": "100", "recurrence": {"kind": "MONTHLY", "anchor": DUE.isoformat(), "day_of_month": 5}, "flexibility": "FIXED"}
    bill_id = web.post(f"{account}/bills", json=rent).json()["id"]
    yield account, bill_id
    del web.headers["Authorization"]


def _mark(account, bill_id, paid_date, due_date=DUE, **request):
    return web.post(f"{account}/bills/{bill_id}/paid-early", json={"due_date": due_date.isoformat(), "paid_date": paid_date.isoformat()}, **request)


def _projection(account):
    return {day["date"]: day for day in web.get(f"{account}/projection", params={"horizon_days": HORIZON}).json()}


def test_marking_paid_before_the_balance_date_and_undoing_it(plan):
    account, bill_id = plan
    before = _projection(account)
    answer = _mark(account, bill_id, date(2026, 12, 28))
    assert answer.status_code == 200, answer.json()
    mark = answer.json()
    assert mark == {"id": mark["id"], "item_id": bill_id, "bill_name": "Rent", "occurrence_date": "2027-01-05", "new_date": "2026-12-28", "created_at": mark["created_at"], "paid_early": True}
    assert web.get(f"{account}/overrides").json() == [mark]

    after = _projection(account)
    assert after["2027-01-05"]["events"] == []
    assert [event["source_date"] for event in after["2027-02-05"]["events"]] == ["2027-02-05"]
    for day, projected in after.items():
        difference = Decimal(projected["closing_balance"]) - Decimal(before[day]["closing_balance"])
        assert difference == (Decimal("100") if day >= "2027-01-05" else 0)

    assert web.delete(f"{account}/overrides/{mark['id']}").status_code == 204
    assert _projection(account) == before
    assert web.get(f"{account}/overrides").json() == []


def test_marking_paid_after_the_balance_date_tags_the_event(plan):
    account, bill_id = plan
    assert _mark(account, bill_id, date(2027, 1, 2)).status_code == 200
    after = _projection(account)
    assert after["2027-01-02"]["events"] == [{"name": "Rent", "amount": "-100", "source_date": "2027-01-05", "posted_date": "2027-01-02", "kind": "bill", "paid_early": True, "item_id": bill_id}]
    assert after["2027-01-05"]["events"] == []
    assert after["2027-02-05"]["events"][0]["paid_early"] is False


def test_events_name_their_bill_even_when_two_bills_share_a_name(plan):
    account, bill_id = plan
    second = {"name": "Rent", "amount": "40", "recurrence": {"kind": "MONTHLY", "anchor": DUE.isoformat(), "day_of_month": 5}, "flexibility": "FIXED"}
    second_id = web.post(f"{account}/bills", json=second).json()["id"]
    income = {"name": "Pay", "amount": "50", "recurrence": {"kind": "MONTHLY", "anchor": DUE.isoformat(), "day_of_month": 5}}
    web.post(f"{account}/incomes", json=income)
    events = _projection(account)["2027-01-05"]["events"]
    assert sorted((event["kind"], event["amount"], event["item_id"]) for event in events) == [("bill", "-100", bill_id), ("bill", "-40", second_id), ("income", "50", None)]

    # Marking one of them leaves the other on its due date.
    assert _mark(account, second_id, date(2027, 1, 2)).status_code == 200
    after = _projection(account)
    assert [(event["item_id"], event["paid_early"]) for event in after["2027-01-02"]["events"]] == [(second_id, True)]
    assert [(event["item_id"], event["paid_early"]) for event in after["2027-01-05"]["events"] if event["kind"] == "bill"] == [(bill_id, False)]


def test_projected_events_carry_the_bill_id():
    account = Account(Decimal("1000"), BALANCE_DATE)
    pay = IncomeSource("Pay", Decimal("50"), RecurrenceRule(RecurrenceType.MONTHLY, DUE, 5))
    other = Bill("Rent", Decimal("40"), RecurrenceRule(RecurrenceType.MONTHLY, DUE, 5), Flexibility.FIXED, item_id=8)
    events = _by_day(project(account, [pay], [RENT, other], HORIZON))[DUE].events
    assert sorted((event.kind.value, event.item_id) for event in events) == [("bill", 7), ("bill", 8), ("income", None)]


def test_paid_today_and_on_the_due_date_are_accepted(plan):
    account, bill_id = plan
    assert _mark(account, bill_id, BALANCE_DATE).status_code == 200
    assert _mark(account, bill_id, DUE).status_code == 200  # Replaces the mark above.
    assert [(mark["new_date"], mark["paid_early"]) for mark in web.get(f"{account}/overrides").json()] == [("2027-01-05", True)]


def test_up_to_31_days_early(plan):
    account, bill_id = plan
    refused = _mark(account, bill_id, NEXT_DUE - timedelta(days=32), NEXT_DUE)
    assert (refused.status_code, refused.json()) == (422, {"detail": "You can mark a payment up to 31 days early."})
    assert _mark(account, bill_id, NEXT_DUE - timedelta(days=31), NEXT_DUE).status_code == 200


LATE = "Pick a date on or before the day this payment is counted."


def test_a_date_after_the_due_date_is_refused(plan):
    account, bill_id = plan
    refused = _mark(account, bill_id, DUE + timedelta(days=1))
    assert (refused.status_code, refused.json()) == (422, {"detail": LATE})
    assert web.get(f"{account}/overrides").json() == []


def test_a_fixed_bill_due_on_a_weekend_can_be_marked_up_to_the_monday(plan):
    account, _ = plan
    saturday = date(2027, 1, 9)
    gym = {"name": "Gym", "amount": "30", "recurrence": {"kind": "MONTHLY", "anchor": saturday.isoformat(), "day_of_month": 9}, "flexibility": "FIXED"}
    gym_id = web.post(f"{account}/bills", json=gym).json()["id"]
    assert [event["name"] for event in _projection(account)["2027-01-11"]["events"]] == ["Gym"]  # Counted on Monday.
    assert _mark(account, gym_id, date(2027, 1, 12), saturday).json() == {"detail": LATE}
    for paid_on in (date(2027, 1, 10), date(2027, 1, 11)):
        answer = _mark(account, gym_id, paid_on, saturday)
        assert answer.status_code == 200, answer.json()
    after = _projection(account)
    assert [(event["name"], event["paid_early"], event["source_date"]) for event in after["2027-01-11"]["events"]] == [("Gym", True, "2027-01-09")]


def test_a_payment_a_suggestion_moved_later_can_be_marked_up_to_its_new_day(plan):
    account, bill_id = plan
    assert web.put(f"{account}/bills/{bill_id}", json=_rent(flexibility="FLEXIBLE")).status_code == 200
    move = {"item_id": bill_id, "occurrence_date": "2027-01-05", "new_date": "2027-01-08"}
    assert web.post(f"{account}/overrides", json=move).status_code == 200
    assert _mark(account, bill_id, date(2027, 1, 9)).json() == {"detail": LATE}
    assert _mark(account, bill_id, date(2027, 1, 8)).status_code == 200
    # The mark replaced the move, so the payment is counted on its own day again once the mark is undone.
    [mark] = web.get(f"{account}/overrides").json()
    assert web.delete(f"{account}/overrides/{mark['id']}").status_code == 204
    assert _mark(account, bill_id, date(2027, 1, 8)).json() == {"detail": LATE}


def _rent(flexibility="FIXED", **recurrence):
    return {"name": "Rent", "amount": "100", "recurrence": {"kind": "MONTHLY", "anchor": DUE.isoformat(), "day_of_month": 5, **recurrence}, "flexibility": flexibility}


def test_new_dates_remove_marks_that_no_longer_match_a_payment(plan):
    account, bill_id = plan
    assert web.put(f"{account}/bills/{bill_id}", json=_rent("FLEXIBLE")).status_code == 200
    assert _mark(account, bill_id, date(2027, 1, 2)).status_code == 200
    assert _mark(account, bill_id, date(2027, 2, 1), NEXT_DUE).status_code == 200
    move = {"item_id": bill_id, "occurrence_date": "2027-03-05", "new_date": "2027-03-08"}
    assert web.post(f"{account}/overrides", json=move).status_code == 200
    kept = lambda: sorted((mark["occurrence_date"], mark["paid_early"]) for mark in web.get(f"{account}/overrides").json())  # noqa: E731
    before = kept()

    # A new name or amount keeps them, and so does an earlier first date on the same day of the month.
    assert web.put(f"{account}/bills/{bill_id}", json={**_rent("FLEXIBLE"), "name": "Flat", "amount": "120"}).status_code == 200
    assert web.put(f"{account}/bills/{bill_id}", json=_rent("FLEXIBLE", anchor="2026-12-05")).status_code == 200
    assert kept() == before == [("2027-01-05", True), ("2027-02-05", True), ("2027-03-05", False)]

    # Due on the 6th now: both marks go. The move stays, as moves always have.
    assert web.put(f"{account}/bills/{bill_id}", json=_rent("FLEXIBLE", anchor="2027-01-06", day_of_month=6)).status_code == 200
    assert kept() == [("2027-03-05", False)]
    assert all(not event.get("paid_early") for day in _projection(account).values() for event in day["events"])


def test_new_dates_remove_only_the_marks_that_no_longer_match(plan):
    account, bill_id = plan
    assert _mark(account, bill_id, date(2027, 1, 2)).status_code == 200
    assert _mark(account, bill_id, date(2027, 2, 1), NEXT_DUE).status_code == 200
    # From February on, so the January payment is no longer due.
    assert web.put(f"{account}/bills/{bill_id}", json=_rent(anchor="2027-02-05")).status_code == 200
    assert [mark["occurrence_date"] for mark in web.get(f"{account}/overrides").json()] == ["2027-02-05"]


def test_a_payment_or_bill_that_does_not_exist(plan):
    account, bill_id = plan
    no_payment = _mark(account, bill_id, date(2027, 1, 2), date(2027, 1, 6))
    assert (no_payment.status_code, no_payment.json()) == (422, {"detail": "This bill has no payment due on that date."})
    assert _mark(account, bill_id, date(2026, 12, 1), date(2026, 12, 5)).status_code == 422  # Before the bill starts.
    assert _mark(account, bill_id + 99, date(2027, 1, 2)).json() == {"detail": "Bill not found"}
    income = {"name": "Pay", "amount": "50", "recurrence": {"kind": "MONTHLY", "anchor": DUE.isoformat(), "day_of_month": 5}}
    income_id = web.post(f"{account}/incomes", json=income).json()["id"]
    assert _mark(account, income_id, date(2027, 1, 2)).json() == {"detail": "Bill not found"}
    assert web.get(f"{account}/overrides").json() == []


def test_accepted_when_the_day_is_complete_or_the_balance_includes_it(plan):
    account, bill_id = plan
    assert web.put(account, json={"starting_balance": "1000", "as_of": BALANCE_DATE.isoformat(), "day_complete": True}).status_code == 200
    move = web.post(f"{account}/overrides", json={"item_id": bill_id, "occurrence_date": "2027-01-05", "new_date": BALANCE_DATE.isoformat()})
    assert move.status_code == 422  # A move to a completed day is still refused.
    assert _mark(account, bill_id, BALANCE_DATE).status_code == 200
    assert _projection(account)["2027-01-05"]["events"] == []

    parking = {"name": "Parking", "amount": "20", "recurrence": {"kind": "ONCE", "anchor": "2026-12-29"}, "flexibility": "FLEXIBLE"}
    parking_id = web.post(f"{account}/bills", json=parking).json()["id"]
    move = web.post(f"{account}/overrides", json={"item_id": parking_id, "occurrence_date": "2026-12-29", "new_date": "2026-12-27"})
    assert move.json() == {"detail": "Your balance already includes this payment."}
    assert _mark(account, parking_id, date(2026, 12, 27), date(2026, 12, 29)).status_code == 200


def test_a_mark_replaces_a_move_and_a_move_cannot_replace_a_mark(plan):
    account, bill_id = plan
    assert web.put(f"{account}/bills/{bill_id}", json=_rent("FLEXIBLE")).status_code == 200
    move = {"item_id": bill_id, "occurrence_date": "2027-01-05", "new_date": "2027-01-08"}
    assert web.post(f"{account}/overrides", json=move).status_code == 200
    assert _mark(account, bill_id, date(2027, 1, 4)).status_code == 200
    assert [(mark["new_date"], mark["paid_early"]) for mark in web.get(f"{account}/overrides").json()] == [("2027-01-04", True)]
    refused = web.post(f"{account}/overrides", json=move)
    assert (refused.status_code, refused.json()) == (409, {"detail": "This payment is marked as paid early. Undo that first to move it."})
    assert len(web.get(f"{account}/overrides").json()) == 1


def test_the_limit_on_marks(plan, monkeypatch):
    account, bill_id = plan
    monkeypatch.setattr(api, "MAX_OVERRIDES", 1)
    assert _mark(account, bill_id, date(2027, 1, 4)).status_code == 200
    assert _mark(account, bill_id, date(2027, 1, 3)).status_code == 200  # Replacing does not count.
    refused = _mark(account, bill_id, date(2027, 2, 4), NEXT_DUE)
    assert (refused.status_code, refused.json()) == (409, {"detail": "A plan can have up to 1 moved or paid-early bills. Undo one to add another."})


def test_deleting_the_bill_removes_the_mark(plan):
    account, bill_id = plan
    assert _mark(account, bill_id, date(2027, 1, 2)).status_code == 200
    assert web.delete(f"{account}/bills/{bill_id}").status_code == 204
    assert web.get(f"{account}/overrides").json() == []


def test_other_people_cannot_see_add_or_undo_a_mark(plan):
    account, bill_id = plan
    mark = _mark(account, bill_id, date(2027, 1, 2)).json()
    stranger = _sign_in("stranger@example.com")
    assert _mark(account, bill_id, date(2027, 1, 3), headers=stranger).json() == {"detail": "Account not found"}
    assert web.get(f"{account}/overrides", headers=stranger).status_code == 404
    assert web.delete(f"{account}/overrides/{mark['id']}", headers=stranger).status_code == 404
    own = web.post("/api/v1/accounts", json={"starting_balance": "5", "as_of": BALANCE_DATE.isoformat()}, headers=stranger).json()["id"]
    sneaky = web.post(f"/api/v1/accounts/{own}/bills/{bill_id}/paid-early", json={"due_date": "2027-01-05", "paid_date": "2027-01-03"}, headers=stranger)
    assert sneaky.json() == {"detail": "Bill not found"}
    assert web.delete(f"/api/v1/accounts/{own}/overrides/{mark['id']}", headers=stranger).status_code == 404
    assert web.get(f"{account}/overrides").json() == [mark]
    assert web.post(f"{account}/bills/{bill_id}/paid-early", json={"due_date": "2027-01-05", "paid_date": "2027-01-03"}, headers={"Authorization": ""}).status_code == 401


def _migrate(path, revision="head"):
    """In its own process, because Alembic changes this one's logging."""
    environment = {**os.environ, "DATABASE_URL": f"sqlite:///{path.as_posix()}"}
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", revision], cwd=Path(api.__file__).parents[1], env=environment, check=True, capture_output=True, timeout=60)


@pytest.mark.sqlite_only
@pytest.mark.parametrize("opened_first", [True, False])
def test_saved_moves_stay_moves_when_the_column_is_added(tmp_path, opened_first):
    path = tmp_path / "old.sqlite"
    _migrate(path, "20261224_0007")
    with closing(sqlite3.connect(path)) as connection, connection:
        connection.execute("INSERT INTO accounts (id, starting_balance, as_of) VALUES (1, '10', '2026-12-30')")
        connection.execute("""INSERT INTO items (id, account_id, kind, name, amount, variance_pct, recurrence_kind, recurrence_anchor, flexibility)
            VALUES (1, 1, 'bill', 'Rent', '100', '0', 'MONTHLY', '2027-01-05', 'FLEXIBLE')""")
        connection.execute("INSERT INTO overrides (account_id, item_id, occurrence_date, new_date) VALUES (1, 1, '2027-01-05', '2027-01-07')")
    if opened_first:  # The API adds the column itself.
        assert [move["paid_early"] for move in ScenarioStore(str(path)).list_overrides(1)] == [False]
    _migrate(path)
    store = ScenarioStore(str(path))
    assert store.get_core_overrides(1) == (BillOccurrenceOverride("Rent", DUE, date(2027, 1, 7), 1, False),)
    with closing(sqlite3.connect(path)) as connection, connection:  # How the previous version saves a move.
        connection.execute("INSERT INTO overrides (account_id, item_id, occurrence_date, new_date) VALUES (1, 1, '2027-02-05', '2027-02-08')")
    assert [move["paid_early"] for move in store.list_overrides(1)] == [False, False]
    store.create_override(1, 1, NEXT_DUE, date(2027, 2, 1), paid_early=True)
    assert [move["paid_early"] for move in store.list_overrides(1)] == [False, True]


# Paid on the balance date, which is not complete: the person says whether the balance already includes it.


def _in_balance(on: date) -> BillOccurrenceOverride:
    return BillOccurrenceOverride("Rent", DUE, on, 7, paid_early=True, in_balance=True)


def test_a_payment_already_in_the_balance_is_left_out_of_the_balance_date():
    account = Account(Decimal("1000"), BALANCE_DATE)
    counted = project(account, [], [RENT], HORIZON, (_paid(BALANCE_DATE),))
    left_out = project(account, [], [RENT], HORIZON, (_in_balance(BALANCE_DATE),))
    assert [event.name for event in counted[0].events] == ["Rent"]
    assert left_out[0].events == ()
    assert [event.source_date for day in left_out for event in day.events] == [NEXT_DUE]  # Only the next month's rent.
    assert all(day.closing_balance == Decimal("1000") for day in left_out if day.date < NEXT_DUE)


def test_already_in_the_balance_means_nothing_on_any_other_day():
    account = Account(Decimal("1000"), BALANCE_DATE)
    paid_on = date(2027, 1, 2)
    assert project(account, [], [RENT], HORIZON, (_in_balance(paid_on),)) == project(account, [], [RENT], HORIZON, (_paid(paid_on),))
    complete = Account(Decimal("1000"), BALANCE_DATE, day_complete=True)  # Left out either way.
    assert project(complete, [], [RENT], HORIZON, (_in_balance(BALANCE_DATE),)) == project(complete, [], [RENT], HORIZON, (_paid(BALANCE_DATE),))


def _mark_in_balance(account, bill_id, paid_date, in_balance=True):
    return web.post(f"{account}/bills/{bill_id}/paid-early", json={"due_date": DUE.isoformat(), "paid_date": paid_date.isoformat(), "in_balance": in_balance})


def test_marking_paid_on_the_balance_date_and_already_in_the_balance(plan):
    account, bill_id = plan
    answer = _mark_in_balance(account, bill_id, BALANCE_DATE)
    assert answer.status_code == 200, answer.json()
    assert answer.json()["in_balance"] is True
    assert web.get(f"{account}/overrides").json() == [answer.json()]
    after = _projection(account)
    assert after[BALANCE_DATE.isoformat()]["events"] == []
    assert after["2027-01-05"]["events"] == []
    assert after["2027-01-05"]["closing_balance"] == "1000"


def test_marking_paid_on_the_balance_date_and_not_in_the_balance(plan):
    account, bill_id = plan
    answer = _mark_in_balance(account, bill_id, BALANCE_DATE, in_balance=False)
    assert answer.status_code == 200, answer.json()
    assert "in_balance" not in answer.json()  # The shape older apps know.
    day = _projection(account)[BALANCE_DATE.isoformat()]
    assert [(event["name"], event["paid_early"]) for event in day["events"]] == [("Rent", True)]
    assert day["closing_balance"] == "900"


def test_already_in_the_balance_is_kept_only_for_the_balance_date(plan):
    account, bill_id = plan
    answer = _mark_in_balance(account, bill_id, date(2027, 1, 2))
    assert answer.status_code == 200, answer.json()
    assert "in_balance" not in answer.json()
    assert [event["name"] for event in _projection(account)["2027-01-02"]["events"]] == ["Rent"]


def test_marking_again_replaces_the_answer(plan):
    account, bill_id = plan
    assert _mark_in_balance(account, bill_id, BALANCE_DATE).status_code == 200
    assert _mark_in_balance(account, bill_id, BALANCE_DATE, in_balance=False).status_code == 200
    assert [mark.get("in_balance", False) for mark in web.get(f"{account}/overrides").json()] == [False]
    assert _projection(account)[BALANCE_DATE.isoformat()]["closing_balance"] == "900"


def _new_balance(account, amount="1000", as_of=BALANCE_DATE, complete=False):
    answer = web.put(account, json={"starting_balance": amount, "as_of": as_of.isoformat(), "day_complete": complete})
    assert answer.status_code == 200, answer.json()


def _answers(account):
    return [mark.get("in_balance", False) for mark in web.get(f"{account}/overrides").json()]


def test_a_new_amount_counts_the_payment_again(plan):
    """The answer was about the balance it replaces. A new balance for the same day, not complete, is from before the payment."""
    account, bill_id = plan
    assert _mark_in_balance(account, bill_id, BALANCE_DATE).status_code == 200
    _new_balance(account, amount="1100")
    [mark] = web.get(f"{account}/overrides").json()
    assert (mark["paid_early"], "in_balance" in mark) == (True, False)
    assert _projection(account)[BALANCE_DATE.isoformat()]["closing_balance"] == "1000"


def test_a_new_balance_date_clears_the_answer(plan):
    account, bill_id = plan
    assert _mark_in_balance(account, bill_id, BALANCE_DATE).status_code == 200
    _new_balance(account, as_of=BALANCE_DATE - timedelta(days=1))
    assert _answers(account) == [False]
    _new_balance(account)  # Back to the first date: the answer stays cleared, so the payment is counted.
    assert _projection(account)[BALANCE_DATE.isoformat()]["closing_balance"] == "900"


@pytest.mark.parametrize("amount", ["1000", "1000.00"])
def test_saving_the_same_balance_again_keeps_the_answer(plan, amount):
    account, bill_id = plan
    assert _mark_in_balance(account, bill_id, BALANCE_DATE).status_code == 200
    _new_balance(account, amount=amount)
    assert _answers(account) == [True]
    assert _projection(account)[BALANCE_DATE.isoformat()]["events"] == []


def test_only_marking_the_day_complete_keeps_the_answer(plan):
    account, bill_id = plan
    assert _mark_in_balance(account, bill_id, BALANCE_DATE).status_code == 200
    _new_balance(account, complete=True)
    assert _answers(account) == [True]
    _new_balance(account, complete=False)
    assert _answers(account) == [True]
    assert _projection(account)[BALANCE_DATE.isoformat()]["closing_balance"] == "1000"


def test_a_balance_date_changed_while_the_mark_is_saved_is_not_missed(plan, monkeypatch):
    """The API checks the dates first. The answer is kept only if the paid date is still the balance date as it is written."""
    account, bill_id = plan
    write = api.store.create_override

    def balance_changes_first(*args, **kwargs):
        _new_balance(account, as_of=BALANCE_DATE - timedelta(days=1))
        return write(*args, **kwargs)

    monkeypatch.setattr(api.store, "create_override", balance_changes_first)
    assert _mark_in_balance(account, bill_id, BALANCE_DATE).status_code == 200
    assert _answers(account) == [False]


def test_the_api_description_still_lists_every_field_of_a_mark():
    description = api.app.openapi()
    schemas = description["components"]["schemas"]

    def resolve(schema):
        while "$ref" in schema:
            schema = schemas[schema["$ref"].rsplit("/", 1)[1]]
        return schema

    def reply(path, method):
        return resolve(description["paths"][path][method]["responses"]["200"]["content"]["application/json"]["schema"])

    plan_path = "/api/v1/accounts/{account_id}"
    marks = [
        reply(f"{plan_path}/bills/{{item_id}}/paid-early", "post"),
        resolve(reply(f"{plan_path}/overrides", "get")["items"]),
        resolve(resolve(reply(f"{plan_path}/export", "get")["properties"]["overrides"])["items"]),
    ]
    fields = {"id", "item_id", "bill_name", "occurrence_date", "new_date", "created_at", "paid_early", "in_balance"}
    for mark in marks:
        assert mark.get("type") == "object" and set(mark["properties"]) == fields
        assert mark["properties"]["in_balance"]["type"] == "boolean"
        assert mark["properties"]["new_date"]["format"] == "date"
        assert "in_balance" not in mark["required"]


def test_a_new_balance_for_another_plan_keeps_the_answer(plan):
    account, bill_id = plan
    assert _mark_in_balance(account, bill_id, BALANCE_DATE).status_code == 200
    stranger = _sign_in("stranger@example.com")
    assert web.put(account, json={"starting_balance": "5", "as_of": BALANCE_DATE.isoformat()}, headers=stranger).status_code == 404
    assert web.get(f"{account}/overrides").json()[0]["in_balance"] is True


def test_the_export_says_which_payments_are_already_in_the_balance(plan):
    account, bill_id = plan
    assert _mark_in_balance(account, bill_id, BALANCE_DATE).status_code == 200
    assert web.post(f"{account}/bills/{bill_id}/paid-early", json={"due_date": NEXT_DUE.isoformat(), "paid_date": "2027-02-01"}).status_code == 200
    marks = web.get(f"{account}/export").json()["overrides"]
    assert [(mark["occurrence_date"], mark.get("in_balance")) for mark in marks] == [("2027-01-05", True), ("2027-02-05", None)]

    workbook = load_workbook(BytesIO(web.get(f"{account}/export.xlsx").content))
    assert [row[4] for row in workbook["Moved bills"].iter_rows(min_row=2, values_only=True)] == ["Paid early, already in balance", "Paid early"]


@pytest.mark.sqlite_only
@pytest.mark.parametrize("opened_first", [True, False])
def test_saved_marks_are_counted_as_before_when_the_in_balance_column_is_added(tmp_path, opened_first):
    path = tmp_path / "old.sqlite"
    _migrate(path, "20261230_0008")
    with closing(sqlite3.connect(path)) as connection, connection:
        connection.execute("INSERT INTO accounts (id, starting_balance, as_of) VALUES (1, '10', '2026-12-30')")
        connection.execute("""INSERT INTO items (id, account_id, kind, name, amount, variance_pct, recurrence_kind, recurrence_anchor, flexibility)
            VALUES (1, 1, 'bill', 'Rent', '100', '0', 'MONTHLY', '2027-01-05', 'FIXED')""")
        connection.execute("INSERT INTO overrides (account_id, item_id, occurrence_date, new_date, paid_early) VALUES (1, 1, '2027-01-05', '2026-12-30', 1)")
    if opened_first:  # The API adds the column itself.
        assert [move["in_balance"] for move in ScenarioStore(str(path)).list_overrides(1)] == [False]
    _migrate(path)
    store = ScenarioStore(str(path))
    assert store.get_core_overrides(1) == (BillOccurrenceOverride("Rent", DUE, BALANCE_DATE, 1, True, False),)
    with closing(sqlite3.connect(path)) as connection, connection:  # How the previous version saves a mark.
        connection.execute("INSERT INTO overrides (account_id, item_id, occurrence_date, new_date, paid_early) VALUES (1, 1, '2027-02-05', '2027-02-01', 1)")
    assert [move["in_balance"] for move in store.list_overrides(1)] == [False, False]
    store.create_override(1, 1, date(2027, 3, 5), BALANCE_DATE, paid_early=True, in_balance=True)
    store.create_override(1, 1, date(2027, 4, 5), date(2027, 4, 6), in_balance=True)  # Only a mark can be in the balance.
    store.create_override(1, 1, date(2027, 5, 5), date(2027, 5, 1), paid_early=True, in_balance=True)  # Not the balance date.
    assert [move["in_balance"] for move in store.list_overrides(1)] == [False, False, True, False, False]
