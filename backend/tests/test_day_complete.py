import calendar
import os
import random
import sqlite3
import subprocess
import sys
from contextlib import closing
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import backend.api as api
from backend.auth import create_access_token
from backend.core.models import Account, Bill, BillOccurrenceOverride, Flexibility, IncomeSource, RecurrenceRule, RecurrenceType
from backend.core.optimizer import optimize_schedule
from backend.core.projection import project
from backend.storage import ScenarioStore


web = TestClient(api.app)
MONDAY = date(2026, 12, 28)
BALANCE = {"starting_balance": "120", "as_of": "2026-12-28"}


@pytest.fixture
def plan(tmp_path, monkeypatch):
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "day.sqlite")))
    user_id, key = api.store.create_user("owner@example.com", "unused")
    web.headers["Authorization"] = f"Bearer {create_access_token(user_id, api.settings.auth_secret, key)}"
    account_id = web.post("/api/v1/accounts", json={"starting_balance": "620", "as_of": "2026-12-16"}).json()["id"]
    yield f"/api/v1/accounts/{account_id}"
    del web.headers["Authorization"]


def _setup(plan, rent="700", flexibility="FIXED"):
    def rule(kind, anchor):
        return {"kind": kind, "anchor": anchor}

    web.post(f"{plan}/incomes", json={"name": "Paycheck", "amount": "900", "recurrence": rule("BIWEEKLY", "2026-12-23")})
    web.post(f"{plan}/bills", json={"name": "Rent", "amount": rent, "flexibility": flexibility, "recurrence": rule("MONTHLY", "2026-12-28")})
    web.post(f"{plan}/bills", json={"name": "Everyday spending", "amount": "100", "flexibility": "FIXED", "recurrence": rule("WEEKLY", "2026-12-16")})


def _closings(plan):
    return {day["date"]: Decimal(day["closing_balance"]) for day in web.get(f"{plan}/projection").json()}


@pytest.mark.parametrize("balance, day_complete, end_of_day", [("120", True, 120), ("820", False, 120), ("120", False, -580)])
def test_a_balance_update_on_the_day_rent_is_paid(plan, balance, day_complete, end_of_day):
    _setup(plan)
    assert web.put(plan, json={"starting_balance": balance, "as_of": "2026-12-28", "day_complete": day_complete}).status_code == 200
    closings = _closings(plan)
    assert closings["2026-12-28"] == end_of_day
    assert closings["2026-12-30"] == end_of_day - 100  # The next day is never left out.


@pytest.mark.parametrize("rent, lowest, on, negative", [("700", 520, "2026-12-16", 0), ("1500", -480, "2027-03-01", 17)])
def test_the_setup_examples(plan, rent, lowest, on, negative):
    _setup(plan, rent)
    closings = _closings(plan)
    assert min(closings.values()) == lowest == closings[on]
    assert sum(closing < 0 for closing in closings.values()) == negative


def test_the_answer_is_saved_returned_and_exported(plan):
    def saved():
        export = web.get(f"{plan}/export").json()["account"]
        assert web.get(plan).json() == export
        return export["day_complete"]

    assert saved() is False
    web.put(plan, json={**BALANCE, "day_complete": True})
    web.put(f"{plan}/cushion", json={"cushion": "50"})
    assert saved() is True
    web.put(plan, json=BALANCE)  # An older app, whose balance is from before that day's bills and income.
    assert saved() is False
    created = web.post("/api/v1/accounts", json={**BALANCE, "day_complete": True}).json()["id"]
    assert web.get(f"/api/v1/accounts/{created}").json()["day_complete"] is True
    assert web.put(plan, json={**BALANCE, "day_complete": "maybe"}).status_code == 422


def test_a_bill_cannot_move_onto_a_complete_day(plan):
    bill = {"name": "Rent", "amount": "700", "flexibility": "FLEXIBLE", "recurrence": {"kind": "ONCE", "anchor": "2026-12-30"}}
    bill_id = web.post(f"{plan}/bills", json=bill).json()["id"]

    def move(to):
        return web.post(f"{plan}/overrides", json={"item_id": bill_id, "occurrence_date": "2026-12-30", "new_date": to})

    def paid():
        return [day["date"] for day in web.get(f"{plan}/projection").json() if day["events"]]

    web.put(plan, json={**BALANCE, "day_complete": True})
    assert move("2026-12-29").status_code == 200
    refused = move("2026-12-28")
    assert (refused.status_code, refused.json()["detail"]) == (422, "Your balance already includes everything paid on that day. Pick a later day.")
    assert paid() == ["2026-12-29"]  # The earlier move stays.

    web.put(plan, json=BALANCE)
    assert move("2026-12-28").status_code == 200
    assert paid() == ["2026-12-28"]
    web.put(plan, json={**BALANCE, "day_complete": True})  # The person says it went through.
    assert paid() == []
    assert len(web.get(f"{plan}/overrides").json()) == 1
    replaced = move("2026-12-31")
    assert replaced.status_code == 200
    assert paid() == ["2026-12-31"]
    assert web.delete(f"{plan}/overrides/{replaced.json()['id']}").status_code == 204
    assert paid() == ["2026-12-30"]

    # The same goes for undoing a move that was saved onto the day.
    web.put(plan, json=BALANCE)
    saved = move("2026-12-28").json()["id"]
    web.put(plan, json={**BALANCE, "day_complete": True})
    assert web.delete(f"{plan}/overrides/{saved}").status_code == 204
    assert paid() == ["2026-12-30"]


@pytest.mark.parametrize("flexibility", ["FLEXIBLE", "WINDOW"])
def test_a_bill_cannot_move_away_from_a_complete_day(plan, flexibility):
    due = "2026-12-28"
    bill = {"name": "Rent", "amount": "700", "flexibility": flexibility, "window_start": 20, "window_end": 31, "recurrence": {"kind": "ONCE", "anchor": due}}
    bill_id = web.post(f"{plan}/bills", json=bill).json()["id"]

    def move(to, occurrence=due):
        return web.post(f"{plan}/overrides", json={"item_id": bill_id, "occurrence_date": occurrence, "new_date": to})

    def paid():
        return [day["date"] for day in web.get(f"{plan}/projection").json() if day["events"]]

    web.put(plan, json={**BALANCE, "day_complete": True})
    refused = move("2026-12-30")
    assert (refused.status_code, refused.json()["detail"]) == (422, "Your balance already includes this payment.")
    assert paid() == []
    web.put(plan, json={**BALANCE, "as_of": "2026-12-27", "day_complete": True})
    assert move("2026-12-30").status_code == 200  # Not paid yet on that balance date.

    web.put(plan, json={**BALANCE, "day_complete": True})
    assert paid() == ["2026-12-30"]
    replaced = move("2026-12-31")
    assert replaced.status_code == 200
    assert paid() == ["2026-12-31"]
    assert web.delete(f"{plan}/overrides/{replaced.json()['id']}").status_code == 204
    assert paid() == []

    web.put(plan, json=BALANCE)  # An app that does not ask about the day works as before.
    assert move("2026-12-30").status_code == 200


def test_a_bill_that_cannot_move_is_not_moved_even_from_a_weekend(plan):
    bill = {"name": "Rent", "amount": "700", "flexibility": "FIXED", "recurrence": {"kind": "ONCE", "anchor": "2026-12-26"}}
    bill_id = web.post(f"{plan}/bills", json=bill).json()["id"]
    web.put(plan, json={**BALANCE, "as_of": "2026-12-26", "day_complete": True})  # It is paid on Monday.
    refused = web.post(f"{plan}/overrides", json={"item_id": bill_id, "occurrence_date": "2026-12-26", "new_date": "2026-12-30"})
    assert refused.status_code == 422
    assert [day["date"] for day in web.get(f"{plan}/projection").json() if day["events"]] == ["2026-12-28"]
    assert web.post(f"{plan}/overrides", json={"item_id": 999, "occurrence_date": "2026-12-28", "new_date": "2026-12-30"}).status_code == 404


@pytest.mark.parametrize("day_complete", [True, False])
def test_a_bill_paid_before_the_balance_date_cannot_move(plan, day_complete):
    def add(name, due, flexibility="FLEXIBLE"):
        bill = {"name": name, "amount": "700", "flexibility": flexibility, "recurrence": {"kind": "ONCE", "anchor": due}}
        return web.post(f"{plan}/bills", json=bill).json()["id"]

    def move(item_id, due, to):
        return web.post(f"{plan}/overrides", json={"item_id": item_id, "occurrence_date": due, "new_date": to})

    def paid():
        return [(event["name"], day["date"]) for day in web.get(f"{plan}/projection").json() for event in day["events"]]

    rent, phone, gym = add("Rent", "2026-12-28"), add("Phone", "2026-12-28"), add("Gym", "2026-12-26", "FIXED")  # A Saturday, paid on Monday the 28th.
    assert move(phone, "2026-12-28", "2026-12-30").status_code == 200
    web.put(plan, json={**BALANCE, "as_of": "2026-12-29", "day_complete": day_complete})
    refused = move(rent, "2026-12-28", "2026-12-30")
    assert (refused.status_code, refused.json()["detail"]) == (422, "Your balance already includes this payment.")
    assert move(gym, "2026-12-26", "2026-12-30").status_code == 422  # It cannot move at all.
    assert paid() == [("Phone", "2026-12-30")]
    replaced = move(phone, "2026-12-28", "2026-12-31")
    assert replaced.status_code == 200
    assert paid() == [("Phone", "2026-12-31")]
    assert web.delete(f"{plan}/overrides/{replaced.json()['id']}").status_code == 204
    assert paid() == []


def _rule(kind, anchor, *days):
    return RecurrenceRule(RecurrenceType[kind], anchor, *days)


def _bill(due, flexibility="FIXED", amount=50):
    return Bill("Rent", Decimal(amount), _rule("ONCE", due), Flexibility[flexibility], item_id=1)


def _posted(as_of, incomes=(), bills=(), moved=None):
    overrides = tuple(BillOccurrenceOverride("Rent", due, new, 1) for due, new in (moved or {}).items())
    series = project(Account(Decimal(0), as_of, day_complete=True), list(incomes), list(bills), 40, overrides)
    return [day.date for day in series for _ in day.events]


def test_an_item_counts_on_the_day_it_is_paid():
    saturday, sunday, tuesday = date(2026, 12, 26), date(2026, 12, 27), date(2026, 12, 29)
    assert _posted(MONDAY, bills=[_bill(saturday)]) == []  # Paid on Monday, and already in the balance.
    assert _posted(saturday, bills=[_bill(saturday)]) == [MONDAY]  # Not paid until Monday.
    assert _posted(sunday, bills=[_bill(saturday)]) == [MONDAY]
    assert _posted(MONDAY, bills=[_bill(tuesday)]) == [tuesday]
    pay = [IncomeSource("Pay", Decimal(50), _rule("ONCE", date(2027, 1, 1)))]  # A holiday, so it arrives the day before.
    assert _posted(date(2026, 12, 31), incomes=pay) == []
    assert _posted(date(2026, 12, 30), incomes=pay) == [date(2026, 12, 31)]


def test_a_moved_bill_counts_on_its_new_date():
    earlier, later = date(2026, 12, 21), date(2026, 12, 30)
    flexible = "FLEXIBLE"
    assert _posted(MONDAY, bills=[_bill(MONDAY, flexible)], moved={MONDAY: later}) == [later]
    assert _posted(MONDAY, bills=[_bill(earlier, flexible)], moved={earlier: later}) == [later]
    for due in (earlier, later):
        assert _posted(MONDAY, bills=[_bill(due, flexible)], moved={due: MONDAY}) == []
    assert _posted(MONDAY, bills=[_bill(MONDAY, flexible)], moved={MONDAY: earlier}) == []


def test_no_suggestion_uses_the_balance_date():
    income = IncomeSource("Pay", Decimal(900), _rule("ONCE", date(2026, 12, 30)))
    phone = Bill("Phone", Decimal(200), _rule("ONCE", date(2026, 12, 29)), Flexibility.FIXED, item_id=2)

    def result(day_complete, due, moved=()):
        account = Account(Decimal(100), MONDAY, day_complete=day_complete)
        return optimize_schedule(account, [income], [_bill(due, "FLEXIBLE", 300), phone], 30, moved)

    assert result(False, MONDAY).moves
    thursday = date(2026, 12, 31)
    moved = (BillOccurrenceOverride("Rent", thursday, MONDAY, 1),)  # Moved to the balance date earlier, so it is paid too.
    for paid in (result(True, MONDAY), result(True, thursday, moved)):
        assert paid.before_negative_days == 1  # The phone bill still leaves something to fix.
        assert paid.moves == ()


# A separate, slow calculation to compare with. It checks every day by itself and shares no code with the app.
HOLIDAYS = {date(2026, 11, 11), date(2026, 11, 26), date(2026, 12, 25), date(2027, 1, 1), date(2027, 1, 18), date(2027, 2, 15), date(2027, 5, 31), date(2027, 6, 18), date(2027, 7, 5)}


def _due(rule, day):
    if day < rule.anchor:
        return 0
    if rule.kind == RecurrenceType.ONCE:
        return int(day == rule.anchor)
    if rule.kind in (RecurrenceType.WEEKLY, RecurrenceType.BIWEEKLY):
        return int((day - rule.anchor).days % (7 if rule.kind == RecurrenceType.WEEKLY else 14) == 0)
    days = [rule.day_of_month, rule.second_day_of_month] if rule.kind == RecurrenceType.SEMI_MONTHLY else [rule.anchor.day]
    last = calendar.monthrange(day.year, day.month)[1]
    return sum(min(number, last) == day.day for number in days)


def _workday(day, step):
    while day.weekday() > 4 or day in HOLIDAYS:
        day += timedelta(days=step)
    return day


def _inside_window(bill, day, new):
    """A move counts for a bill that can move; for one with a window, only to a day of it in the same month."""
    if new is None or bill.flexibility == Flexibility.FIXED:
        return False
    if bill.flexibility == Flexibility.FLEXIBLE:
        return True
    last = calendar.monthrange(day.year, day.month)[1]
    first_day = min(bill.window_start, last)
    return (new.year, new.month) == (day.year, day.month) and first_day <= new.day <= max(first_day, min(bill.window_end, last))


def _simple_closings(account, incomes, bills, horizon, moved):
    changes = {}
    for offset in range(-40, horizon + 40):
        day = account.as_of + timedelta(days=offset)
        for income in incomes:
            paid = _workday(day, -1)
            changes[paid] = changes.get(paid, 0) + _due(income.recurrence, day) * income.amount
        for bill in bills:
            paid = moved.get((bill.item_id, day)) if _inside_window(bill, day, moved.get((bill.item_id, day))) else None
            paid = paid or (_workday(day, 1) if bill.flexibility == Flexibility.FIXED else day)
            changes[paid] = changes.get(paid, 0) - _due(bill.recurrence, day) * bill.amount
    if account.day_complete:
        changes[account.as_of] = 0
    balance, closings = account.starting_balance, []
    for offset in range(horizon):
        balance += changes.get(account.as_of + timedelta(days=offset), 0)
        closings.append(balance)
    return closings


def _random_plan(pick):
    as_of = date(2026, 12, 14) + timedelta(days=pick.randrange(60))

    def rule():
        anchor = as_of + timedelta(days=pick.randrange(-35, 35))
        kind = pick.choice(list(RecurrenceType))
        first = pick.randrange(1, 28)
        return RecurrenceRule(kind, anchor, *((first, pick.randrange(first + 1, 32)) if kind == RecurrenceType.SEMI_MONTHLY else ()))

    incomes = [IncomeSource(f"Pay {number}", Decimal(pick.randrange(100, 900)), rule()) for number in range(pick.randrange(1, 3))]
    bills = []
    for number in range(1, pick.randrange(2, 6)):
        window = sorted((pick.randrange(1, 32), pick.randrange(1, 32)))
        bills.append(Bill(f"Bill {number}", Decimal(pick.randrange(20, 600)), rule(), pick.choice(list(Flexibility)), Decimal(0), *window, number))
    horizon = pick.randrange(1, 91)
    moved = {}
    for bill in bills:
        for offset in range(-31, min(horizon, 40)):
            day = as_of + timedelta(days=offset)
            if bill.flexibility != Flexibility.FIXED and _due(bill.recurrence, day) and pick.random() < 0.3:
                moved[bill.item_id, day] = pick.choice([as_of, as_of + timedelta(days=1), day + timedelta(days=pick.randrange(-20, 21))])
    moved = {key: new for key, new in moved.items() if abs((new - key[1]).days) <= 31}
    return Account(Decimal(pick.randrange(-100, 600)), as_of, day_complete=pick.random() < 0.7), incomes, bills, horizon, moved


def _overrides(moved):
    return tuple(BillOccurrenceOverride(f"Bill {number}", day, new, number) for (number, day), new in moved.items())


def test_random_plans_match_a_separate_calculation():
    pick, moves, left_out = random.Random(20261228), 0, 0
    for _ in range(400):
        account, incomes, bills, horizon, moved = _random_plan(pick)
        series = project(account, incomes, bills, horizon, _overrides(moved))
        assert [day.closing_balance for day in series] == _simple_closings(account, incomes, bills, horizon, moved)
        other = Account(account.starting_balance, account.as_of)
        left_out += account.day_complete and bool(project(other, incomes, bills, 1, _overrides(moved))[0].events)

        for move in optimize_schedule(account, incomes, bills, horizon, _overrides(moved)).moves:
            bill = next(bill for bill in bills if bill.item_id == move.item_id)
            saved = moved.get((move.item_id, move.original_date))
            before = saved if _inside_window(bill, move.original_date, saved) else move.original_date
            assert not account.day_complete or account.as_of not in (before, move.new_date)
            moved[move.item_id, move.original_date] = move.new_date
            closings = _simple_closings(account, incomes, bills, horizon, moved)
            assert (move.after_min_balance, move.after_negative_days) == (min(closings), sum(closing < 0 for closing in closings))
            moves += account.day_complete
    assert moves > 50 and left_out > 50  # Enough of both to mean something.


def test_every_suggestion_is_accepted(plan):
    pick, accepted = random.Random(20261229), {True: 0, False: 0}
    account_id = int(plan.rsplit("/", 1)[1])
    user_id = api.store.get_user_by_email("owner@example.com")["id"]
    for _ in range(150):
        account, incomes, bills, horizon, moved = _random_plan(pick)
        api.store.update_account(account_id, user_id, account)
        for kind in ("income", "bill"):
            for record in api.store.list_items(account_id, kind):
                api.store.delete_item(account_id, record.id, kind)
        for income in incomes:
            api.store.create_income(account_id, income)
        ids = {bill.item_id: api.store.create_bill(account_id, bill) for bill in bills}
        for (number, day), new in moved.items():
            api.store.create_override(account_id, ids[number], day, new)
        saved = [api.store.get_items(account_id, kind) for kind in ("income", "bill")]
        for move in optimize_schedule(account, *saved, horizon, api.store.get_core_overrides(account_id)).moves:
            body = {"item_id": move.item_id, "occurrence_date": move.original_date.isoformat(), "new_date": move.new_date.isoformat()}
            answer = web.post(f"{plan}/overrides", json=body)
            assert answer.status_code == 200, answer.json()
            accepted[account.day_complete] += 1
    assert min(accepted.values()) > 20  # Enough of both to mean something.


def _migrate(path, revision="head"):
    """In its own process, because Alembic changes this one's logging."""
    environment = {**os.environ, "DATABASE_URL": f"sqlite:///{path.as_posix()}"}
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", revision], cwd=Path(api.__file__).parents[1], env=environment, check=True, capture_output=True, timeout=60)


@pytest.mark.sqlite_only
@pytest.mark.parametrize("opened_first", [True, False])
def test_existing_plans_do_not_change_when_the_column_is_added(tmp_path, opened_first):
    path = tmp_path / "old.sqlite"
    _migrate(path, "20261216_0005")
    with closing(sqlite3.connect(path)) as connection, connection:
        connection.execute("INSERT INTO accounts (id, starting_balance, as_of, cushion) VALUES (1, '250.75', '2026-12-28', '40')")
    if opened_first:  # The API adds the column itself.
        assert ScenarioStore(str(path)).get_account(1).day_complete is False
    _migrate(path)
    store = ScenarioStore(str(path))
    assert store.get_account(1) == Account(Decimal("250.75"), MONDAY, Decimal(40))
    with closing(sqlite3.connect(path)) as connection, connection:  # How the previous version adds a plan.
        connection.execute("INSERT INTO accounts (id, starting_balance, as_of, cushion) VALUES (2, '5', '2026-12-28', '0')")
    assert store.get_account(2).day_complete is False
    complete = store.create_account(Account(Decimal(5), MONDAY, day_complete=True))
    _migrate(path)
    assert store.get_account(complete).day_complete is True
