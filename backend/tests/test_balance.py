from datetime import date
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

import backend.api as api
from backend.auth import create_access_token
from backend.core.models import Account, Bill, BillOccurrenceOverride, Flexibility, IncomeSource, RecurrenceRule, RecurrenceType
from backend.core.projection import project
from backend.storage import ScenarioStore


web = TestClient(api.app)
BALANCE = {"starting_balance": "250.75", "as_of": "2025-07-10"}


def _sign_in(email):
    user_id, key = api.store.create_user(email, "unused")
    return {"Authorization": f"Bearer {create_access_token(user_id, api.settings.auth_secret, key)}"}


@pytest.fixture
def owner(tmp_path, monkeypatch):
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "balance.sqlite")))
    return _sign_in("owner@example.com")


@pytest.fixture
def plan(owner):
    account_id = web.post("/api/v1/accounts", headers=owner, json={"starting_balance": "100.00", "as_of": "2025-06-13"}).json()["id"]
    return f"/api/v1/accounts/{account_id}"


def test_a_new_balance_restarts_the_projection_and_keeps_the_plan(owner, plan):
    bill = {"name": "Rent", "amount": "50.00", "recurrence": {"kind": "MONTHLY", "anchor": "2025-06-16"}, "flexibility": "FLEXIBLE"}
    bill_id = web.post(f"{plan}/bills", headers=owner, json=bill).json()["id"]
    web.post(f"{plan}/overrides", headers=owner, json={"item_id": bill_id, "occurrence_date": "2025-07-16", "new_date": "2025-07-21"})
    assert web.put(plan, headers=owner, json=BALANCE).status_code == 200

    days = web.get(f"{plan}/projection", headers=owner).json()
    assert (days[0]["date"], days[0]["opening_balance"], len(days)) == ("2025-07-10", "250.75", 90)
    assert [day["date"] for day in days if day["events"]] == ["2025-07-21", "2025-08-16", "2025-09-16"]
    exported = web.get(f"{plan}/export", headers=owner).json()
    assert exported["account"]["starting_balance"] == "250.75"
    assert len(exported["bills"]) == len(exported["overrides"]) == 1


def test_a_recommendation_can_replace_an_earlier_move(owner):
    """The best move can be for a bill that was already moved."""
    account_id = web.post("/api/v1/accounts", headers=owner, json={"starting_balance": "35", "as_of": "2025-05-28"}).json()["id"]
    plan = f"/api/v1/accounts/{account_id}"
    web.post(f"{plan}/incomes", headers=owner, json={"name": "Pay", "amount": "280", "recurrence": {"kind": "BIWEEKLY", "anchor": "2025-05-30"}})
    ids = {}
    for name, amount, kind, anchor in (("A", "240", "MONTHLY", "2025-06-02"), ("B", "183", "BIWEEKLY", "2025-06-07"), ("C", "137", "ONCE", "2025-05-19")):
        bill = {"name": name, "amount": amount, "recurrence": {"kind": kind, "anchor": anchor}, "flexibility": "FLEXIBLE"}
        ids[name] = web.post(f"{plan}/bills", headers=owner, json=bill).json()["id"]

    def move(name, occurrence, new):
        return web.post(f"{plan}/overrides", headers=owner, json={"item_id": ids[name], "occurrence_date": occurrence, "new_date": new})

    for occurrence, new in (("2025-06-02", "2025-06-27"), ("2025-07-02", "2025-07-25"), ("2025-08-02", "2025-08-08")):
        move("A", occurrence, new)
    best = web.get(f"{plan}/optimization", headers=owner).json()["moves"][0]
    moved = web.get(f"{plan}/overrides", headers=owner).json()
    assert (best["bill_name"], best["original_date"]) in [(item["bill_name"], item["occurrence_date"]) for item in moved]
    assert move(best["bill_name"], best["original_date"], best["new_date"]).status_code == 200
    after = web.get(f"{plan}/overrides", headers=owner).json()
    assert len(after) == len(moved) and best["new_date"] in [item["new_date"] for item in after]


def test_a_bill_moves_at_most_31_days(owner, plan):
    bill = {"name": "Rent", "amount": "50", "recurrence": {"kind": "ONCE", "anchor": "2025-07-01"}, "flexibility": "FLEXIBLE"}
    move = {"item_id": web.post(f"{plan}/bills", headers=owner, json=bill).json()["id"], "occurrence_date": "2025-07-01"}
    assert web.post(f"{plan}/overrides", headers=owner, json={**move, "new_date": "2025-08-02"}).status_code == 422
    assert web.post(f"{plan}/overrides", headers=owner, json={**move, "new_date": "2025-08-01"}).status_code == 200
    web.put(plan, headers=owner, json={**BALANCE, "as_of": "2025-08-01"})
    assert web.get(f"{plan}/projection", headers=owner).json()[0]["events"][0]["source_date"] == "2025-07-01"


def test_only_the_owner_can_change_a_balance(owner, plan):
    stranger = _sign_in("stranger@example.com")
    assert web.put(plan, json=BALANCE).status_code == 401
    assert web.put(plan, headers=stranger, json=BALANCE).status_code == 404
    assert web.put("/api/v1/accounts/999", headers=owner, json=BALANCE).status_code == 404
    assert web.get(f"{plan}/export", headers=owner).json()["account"]["starting_balance"] == "100.00"


def test_an_overdrawn_balance_is_accepted_and_bad_values_are_not(owner, plan):
    assert web.put(plan, headers=owner, json={**BALANCE, "starting_balance": "-20.50"}).status_code == 200
    for change in ({"starting_balance": "1.234"}, {"starting_balance": "lots"}, {"as_of": "soon"}, {"as_of": "9999-12-31"}):
        assert web.put(plan, headers=owner, json={**BALANCE, **change}).status_code == 422


def _events(as_of, days, incomes=(), bills=(), overrides=()):
    series = project(Account(Decimal(0), as_of), list(incomes), list(bills), days, tuple(overrides))
    return [(event.name, event.source_date, day.date) for day in series for event in day.events]


def _bill(anchor, flexibility=Flexibility.FLEXIBLE, kind=RecurrenceType.ONCE):
    return Bill("Rent", Decimal(50), RecurrenceRule(kind, anchor), flexibility, item_id=1)


def test_a_bill_moved_past_the_balance_date_is_still_owed():
    due, moved = date(2025, 7, 3), date(2025, 7, 21)
    override = BillOccurrenceOverride("Rent", due, moved, 1)
    assert _events(date(2025, 7, 10), 30, bills=[_bill(due)], overrides=[override]) == [("Rent", due, moved)]
    assert _events(date(2025, 7, 22), 30, bills=[_bill(due)], overrides=[override]) == []  # Already paid.
    assert _events(date(2025, 7, 10), 30, bills=[_bill(due)]) == []


def test_a_weekend_bill_is_still_owed_on_monday():
    saturday, monday = date(2025, 7, 12), date(2025, 7, 14)
    bill = _bill(saturday, Flexibility.FIXED, RecurrenceType.MONTHLY)
    assert _events(monday, 5, bills=[bill]) == [("Rent", saturday, monday)]
    assert _events(date(2025, 7, 15), 5, bills=[bill]) == []


def test_payments_that_post_before_a_later_date_count_at_the_end():
    saturday = date(2025, 7, 12)
    income = IncomeSource("Pay", Decimal(50), RecurrenceRule(RecurrenceType.ONCE, saturday))
    assert _events(date(2025, 7, 7), 5, incomes=[income]) == [("Pay", saturday, date(2025, 7, 11))]
    early = BillOccurrenceOverride("Rent", date(2025, 7, 25), date(2025, 7, 9), 1)
    assert _events(date(2025, 7, 7), 5, bills=[_bill(date(2025, 7, 25))], overrides=[early]) == [("Rent", date(2025, 7, 25), date(2025, 7, 9))]
