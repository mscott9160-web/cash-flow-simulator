from datetime import date, timedelta
from decimal import Decimal
from time import perf_counter

import pytest
from fastapi.testclient import TestClient

import backend.api as api
from backend.auth import auth_rate_limiter, create_access_token
from backend.core.models import Account, Bill, Flexibility, IncomeSource, RecurrenceRule, RecurrenceType
from backend.core.optimizer import MAX_MOVES, optimize_schedule
from backend.core.recurrence import expand_recurrence
from backend.storage import ScenarioStore


web = TestClient(api.app)
BILL = {"name": "Rent", "amount": "50.00", "recurrence": {"kind": "ONCE", "anchor": "2025-06-16"}, "flexibility": "FIXED"}


@pytest.fixture
def plan(tmp_path, monkeypatch):
    """A signed-in visitor with an empty plan. Returns its path."""
    auth_rate_limiter.clear()
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "limits.sqlite")))
    user_id = api.store.create_user("limits@example.com", "unused")
    web.headers["Authorization"] = f"Bearer {create_access_token(user_id, api.settings.auth_secret)}"
    account_id = web.post("/api/v1/accounts", json={"starting_balance": "100.00", "as_of": "2025-06-13"}).json()["id"]
    yield f"/api/v1/accounts/{account_id}"
    del web.headers["Authorization"]


def test_projections_need_an_account():
    assert web.post("/api/v1/projection", json={}).status_code == 404


def test_large_requests_are_refused(plan):
    url = "/api/v1/auth/login"
    assert web.post(url, content=b" " * api.MAX_BODY_BYTES).status_code == 422
    refused = web.post(url, content=b" " * (api.MAX_BODY_BYTES + 1), headers={"Origin": "http://localhost:5173"})
    assert refused.status_code == 413
    assert refused.headers["access-control-allow-origin"] == "http://localhost:5173"  # So the web app can show the message.
    chunks = (b" " * 1024 for _ in range(1000))  # Sent without a Content-Length.
    assert web.post(url, content=chunks).status_code == 413


@pytest.mark.parametrize("change", [
    {"name": "a\x00b"},
    {"amount": "0"},
    {"amount": "1E+999999"},
    {"recurrence": {"kind": "WEEKLY", "anchor": "0001-01-01"}},
    {"recurrence": {"kind": "ONCE", "anchor": "9999-12-31"}},
])
def test_extreme_bills_are_refused(plan, change):
    assert web.post(f"{plan}/bills", json={**BILL, **change}).status_code == 422


@pytest.mark.parametrize("change", [{"as_of": "9999-12-31"}, {"starting_balance": "1E+999999"}, {"starting_balance": "-1E+999999"}])
def test_extreme_plans_are_refused(plan, change):
    assert web.post("/api/v1/accounts", json={"starting_balance": "0", "as_of": "2025-06-13", **change}).status_code == 422


def test_the_number_of_saved_things_is_limited(plan, monkeypatch):
    monkeypatch.setattr(api, "MAX_ITEMS", 2)
    monkeypatch.setattr(api, "MAX_OVERRIDES", 1)
    monkeypatch.setattr(api, "MAX_ACCOUNTS", 1)
    bill_id = web.post(f"{plan}/bills", json=BILL).json()["id"]
    income = {"name": "Pay", "amount": "1", "recurrence": BILL["recurrence"]}
    assert [web.post(f"{plan}/incomes", json=income).status_code for _ in range(2)] == [200, 409]
    assert web.post(f"{plan}/bills", json=BILL).status_code == 409
    assert web.put(f"{plan}/bills/{bill_id}", json=BILL).status_code == 200  # Editing still works at the limit.
    moves = [web.post(f"{plan}/overrides", json={"item_id": bill_id, "occurrence_date": f"2025-06-{day}", "new_date": "2025-06-20"}) for day in (16, 17)]
    assert [move.status_code for move in moves] == [200, 409]
    assert web.post("/api/v1/accounts", json={"starting_balance": "0", "as_of": "2025-06-13"}).status_code == 409


def test_horizons_and_repeated_optimizations_are_limited(plan, monkeypatch):
    assert web.get(f"{plan}/projection?horizon_days=366").status_code == 200
    assert web.get(f"{plan}/projection?horizon_days=367").status_code == 422
    assert web.get(f"{plan}/projection?horizon_days=0").status_code == 422
    assert web.get(f"{plan}/optimization?horizon_days=91").status_code == 422
    monkeypatch.setattr(api, "OPTIMIZATIONS_PER_MINUTE", 2)
    assert [web.get(f"{plan}/optimization").status_code for _ in range(3)] == [200, 200, 429]


def test_an_old_weekly_anchor_keeps_its_rhythm():
    anchor = date(2024, 1, 3)
    for kind, step in ((RecurrenceType.WEEKLY, 7), (RecurrenceType.BIWEEKLY, 14)):
        for offset in range(30):
            start = date(2025, 6, 1) + timedelta(days=offset)
            days = [start + timedelta(days=day) for day in range(60)]
            assert expand_recurrence(RecurrenceRule(kind, anchor), start, days[-1]) == [day for day in days if (day - anchor).days % step == 0]


def test_the_largest_plan_is_optimized_quickly():
    as_of = date(2025, 1, 1)
    bills = [Bill(f"Bill {i}", Decimal(100 + i), RecurrenceRule(RecurrenceType.WEEKLY, as_of + timedelta(days=i % 7)), Flexibility.FLEXIBLE, item_id=i) for i in range(api.MAX_ITEMS - 1)]
    income = IncomeSource("Pay", Decimal(20000), RecurrenceRule(RecurrenceType.WEEKLY, as_of + timedelta(days=3)))
    started = perf_counter()
    result = optimize_schedule(Account(Decimal(500), as_of), [income], bills, api.MAX_OPTIMIZATION_DAYS)
    assert 0 < len(result.moves) <= MAX_MOVES
    assert perf_counter() - started < 20  # About one second. Recalculating every projection took many minutes.
