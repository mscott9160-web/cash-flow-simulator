from datetime import date
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

import backend.api as api
from backend.auth import create_access_token
from backend.core.models import Account, IncomeSource, RecurrenceRule, RecurrenceType
from backend.core.projection import project
from backend.core.recurrence import expand_recurrence
from backend.storage import ScenarioStore


web = TestClient(api.app)
PAY = {"name": "Pay", "amount": "100"}
BILL = {"name": "Rent", "amount": "100", "flexibility": "FLEXIBLE"}


@pytest.fixture
def plan(tmp_path, monkeypatch):
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "accuracy.sqlite")))
    user_id = api.store.create_user("owner@example.com", "unused")
    web.headers["Authorization"] = f"Bearer {create_access_token(user_id, api.settings.auth_secret)}"
    account_id = web.post("/api/v1/accounts", json={"starting_balance": "100", "as_of": "2026-12-16"}).json()["id"]
    yield f"/api/v1/accounts/{account_id}"
    del web.headers["Authorization"]


def _twice(anchor="2026-12-16", **days):
    return {"kind": "SEMI_MONTHLY", "anchor": anchor, **days}


DAYS = {"day_of_month": 5, "second_day_of_month": 20}


def _paid(plan):
    return [day["date"] for day in web.get(f"{plan}/projection").json() for _ in day["events"]]


def test_each_move_has_its_own_result(plan):
    for name, amount, due in (("Car", "300", "2026-12-20"), ("Phone", "250", "2026-12-21")):
        web.post(f"{plan}/bills", json={**BILL, "name": name, "amount": amount, "recurrence": {"kind": "ONCE", "anchor": due}})
    web.post(f"{plan}/incomes", json={"name": "Pay", "amount": "900", "recurrence": {"kind": "ONCE", "anchor": "2026-12-28"}})
    result = web.get(f"{plan}/optimization").json()
    assert len(result["moves"]) == 2
    assert (result["before_negative_days"], result["after_negative_days"]) == (8, 0)
    assert result["moves"][-1]["after_negative_days"] == 0
    assert result["moves"][-1]["after_min_balance"] == result["after_min_balance"]
    for move in result["moves"]:  # Applying the moves one by one gives exactly what each one promised.
        bill_id = next(bill["id"] for bill in web.get(f"{plan}/bills").json() if bill["name"] == move["bill_name"])
        web.post(f"{plan}/overrides", json={"item_id": bill_id, "occurrence_date": move["original_date"], "new_date": move["new_date"]})
        closings = [Decimal(day["closing_balance"]) for day in web.get(f"{plan}/projection").json()]
        assert Decimal(move["after_min_balance"]) == min(closings)
        assert move["after_negative_days"] == sum(closing < 0 for closing in closings)
    assert result["moves"][0]["after_negative_days"] > 0  # One move was never enough.


def test_a_move_says_which_of_two_bills_with_one_name_it_means(plan):
    small, large = (
        web.post(f"{plan}/bills", json={**BILL, "name": "Loan", "amount": amount, "recurrence": {"kind": "ONCE", "anchor": "2026-12-20"}}).json()["id"]
        for amount in ("50", "300")
    )
    web.post(f"{plan}/incomes", json={**PAY, "amount": "900", "recurrence": {"kind": "ONCE", "anchor": "2026-12-28"}})
    (move,) = web.get(f"{plan}/optimization").json()["moves"]
    assert (move["item_id"], move["bill_name"], move["after_negative_days"]) == (large, "Loan", 0)

    def negative_days_after_moving(item_id):
        override = {"item_id": item_id, "occurrence_date": move["original_date"], "new_date": move["new_date"]}
        override_id = web.post(f"{plan}/overrides", json=override).json()["id"]
        days = web.get(f"{plan}/projection").json()
        web.delete(f"{plan}/overrides/{override_id}")
        return sum(Decimal(day["closing_balance"]) < 0 for day in days)

    assert negative_days_after_moving(move["item_id"]) == 0
    assert negative_days_after_moving(small) > 0


@pytest.mark.parametrize(("path", "item"), [("incomes", PAY), ("bills", BILL)])
def test_the_chosen_days_are_kept_everywhere(plan, path, item):
    item_id = web.post(f"{plan}/{path}", json={**item, "recurrence": _twice(**DAYS)}).json()["id"]

    def saved():
        listed, exported = web.get(f"{plan}/{path}").json(), web.get(f"{plan}/export").json()[path]
        assert listed[0]["recurrence"] == exported[0]["recurrence"]
        return listed[0]["recurrence"]

    assert saved() == _twice(**DAYS)
    # December 20 and February 20 are on weekends, so pay comes early.
    assert _paid(plan) == (["2026-12-18", "2027-01-05", "2027-01-20", "2027-02-05", "2027-02-19", "2027-03-05"] if path == "incomes"
                           else ["2026-12-20", "2027-01-05", "2027-01-20", "2027-02-05", "2027-02-20", "2027-03-05"])
    changed = {"day_of_month": 10, "second_day_of_month": 25}
    assert web.put(f"{plan}/{path}/{item_id}", json={**item, "recurrence": _twice(**changed)}).status_code == 200
    assert saved() == _twice(**changed)
    # Installed apps do not send the days. Editing an amount there must not move every payment.
    assert web.put(f"{plan}/{path}/{item_id}", json={**item, "amount": "120", "recurrence": _twice("2026-12-17")}).status_code == 200
    assert saved() == _twice("2026-12-17", **changed)
    web.put(f"{plan}/{path}/{item_id}", json={**item, "recurrence": {"kind": "MONTHLY", "anchor": "2026-12-20"}})
    web.put(f"{plan}/{path}/{item_id}", json={**item, "recurrence": _twice()})
    assert saved() == _twice(day_of_month=None, second_day_of_month=None)


def test_items_without_days_keep_the_1st_and_15th_and_can_be_recognized(plan):
    web.post(f"{plan}/incomes", json={**PAY, "recurrence": _twice("2026-12-20")})
    recurrence = web.get(f"{plan}/incomes").json()[0]["recurrence"]
    assert (recurrence["day_of_month"], recurrence["second_day_of_month"]) == (None, None)
    assert _paid(plan) == ["2026-12-31", "2027-01-15", "2027-02-01", "2027-02-12", "2027-03-01", "2027-03-15"]


@pytest.mark.parametrize(("recurrence", "message"), [
    (_twice(day_of_month=5), "Enter both days of the month"),
    (_twice(second_day_of_month=20), "Enter both days of the month"),
    (_twice(day_of_month=15, second_day_of_month=15), "Choose two different days of the month"),
    (_twice(day_of_month=28, second_day_of_month=31), "Choose at least one day before the 28th, because both would be the same date in February"),
    (_twice(day_of_month=30, second_day_of_month=29), "Choose at least one day before the 28th, because both would be the same date in February"),
    ({**_twice(**DAYS), "kind": "MONTHLY"}, "Only something that happens twice a month can have a second day"),
])
def test_days_that_cannot_be_right_are_refused(plan, recurrence, message):
    item_id = web.post(f"{plan}/incomes", json={**PAY, "recurrence": _twice(**DAYS)}).json()["id"]
    bill_id = web.post(f"{plan}/bills", json={**BILL, "recurrence": _twice(**DAYS)}).json()["id"]
    for send, path, item in ((web.post, "incomes", PAY), (web.put, f"incomes/{item_id}", PAY), (web.post, "bills", BILL), (web.put, f"bills/{bill_id}", BILL)):
        refused = send(f"{plan}/{path}", json={**item, "recurrence": recurrence})
        assert refused.status_code == 422
        assert [(error["loc"][-1], error["msg"]) for error in refused.json()["detail"]] == [("second_day_of_month", message)]


@pytest.mark.parametrize("days", [{"day_of_month": 0, "second_day_of_month": 15}, {"day_of_month": 1, "second_day_of_month": 32}, {"day_of_month": "x", "second_day_of_month": 15}])
def test_days_outside_a_month_are_refused_once(plan, days):
    refused = web.post(f"{plan}/incomes", json={**PAY, "recurrence": _twice(**days)})
    assert refused.status_code == 422 and len(refused.json()["detail"]) == 1


@pytest.mark.parametrize("days", [(27, 31), (31, 1), (15, 31)])
def test_the_last_day_of_the_month_can_be_chosen(plan, days):
    recurrence = _twice(day_of_month=days[0], second_day_of_month=days[1])
    assert web.post(f"{plan}/incomes", json={**PAY, "recurrence": recurrence}).status_code == 200
    assert "2027-02-26" in _paid(plan)  # The last day, Sunday the 28th, is paid on Friday.


def _rule(first, second, anchor=date(2027, 1, 1)):
    return RecurrenceRule(RecurrenceType.SEMI_MONTHLY, anchor, first, second)


def _days(rule, start=date(2027, 1, 1), end=date(2027, 4, 30)):
    return [(day.month, day.day) for day in expand_recurrence(rule, start, end)]


def test_late_days_use_the_last_day_of_a_short_month():
    assert _days(_rule(15, 31)) == [(1, 15), (1, 31), (2, 15), (2, 28), (3, 15), (3, 31), (4, 15), (4, 30)]
    assert (2, 29) in _days(_rule(15, 30, date(2028, 1, 1)), date(2028, 1, 1), date(2028, 2, 29))
    assert _days(_rule(31, 15)) == _days(_rule(15, 31))


def test_two_payments_on_one_date_are_still_two():
    assert _days(_rule(30, 31)) == [(1, 30), (1, 31), (2, 28), (2, 28), (3, 30), (3, 31), (4, 30), (4, 30)]
    income = IncomeSource("Pay", Decimal(100), _rule(30, 31))
    series = project(Account(Decimal(0), date(2027, 4, 1)), [income], [], 30)
    assert series[-1].closing_balance == 200
    # The 15th and 16th of May 2027 are a weekend, so both come on Friday the 14th.
    weekend = project(Account(Decimal(0), date(2027, 5, 1)), [IncomeSource("Pay", Decimal(100), _rule(15, 16))], [], 31)
    assert [(day.date.day, len(day.events), day.closing_balance) for day in weekend if day.events] == [(14, 2, 200)]


def test_equal_days_saved_earlier_stay_one_payment():
    assert _days(_rule(15, 15), end=date(2027, 2, 28)) == [(1, 15), (2, 15)]


def test_nothing_is_paid_before_the_first_date():
    assert _days(_rule(5, 20, date(2027, 1, 20)), end=date(2027, 2, 28)) == [(1, 20), (2, 5), (2, 20)]
    assert _days(_rule(5, 20, date(2027, 1, 6)), end=date(2027, 1, 31)) == [(1, 20)]
