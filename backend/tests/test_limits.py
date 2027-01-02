import asyncio
import inspect
import random
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import date, timedelta
from decimal import Decimal
from threading import Event
from time import perf_counter

import pytest
from fastapi.testclient import TestClient

import backend.api as api
from backend.auth import auth_rate_limiter, create_access_token
from backend.core.models import Account, Bill, BillOccurrenceOverride, Flexibility, IncomeSource, RecurrenceRule, RecurrenceType
from backend.core.optimizer import MAX_MOVES, optimize_schedule
from backend.core.projection import project
from backend.core.recurrence import expand_recurrence
from backend.core.scheduling import allowed_bill_dates
from backend.storage import ScenarioStore


web = TestClient(api.app)
BILL = {"name": "Rent", "amount": "50.00", "recurrence": {"kind": "ONCE", "anchor": "2025-06-16"}, "flexibility": "FIXED"}


@pytest.fixture
def plan(tmp_path, monkeypatch):
    """A signed-in visitor with an empty plan. Returns its path."""
    auth_rate_limiter.clear()
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "limits.sqlite")))
    user_id, key = api.store.create_user("limits@example.com", "unused")
    web.headers["Authorization"] = f"Bearer {create_access_token(user_id, api.settings.auth_secret, key)}"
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


def test_an_interrupted_upload_reaches_the_app_as_a_disconnect():
    seen = []
    messages = iter([{"type": "http.request", "body": b"abc", "more_body": True}, {"type": "http.disconnect"}, {"type": "http.disconnect"}])

    async def receive():
        return next(messages)

    async def app(scope, receive, send):
        seen.extend([await receive(), await receive()])

    asyncio.run(api.BodyLimit(app)({"type": "http"}, receive, None))
    assert seen == [{"type": "http.request", "body": b"abc", "more_body": True}, {"type": "http.disconnect"}]


def test_health_does_not_wait_for_a_worker_thread():
    assert inspect.iscoroutinefunction(api.health)


def test_emails_cannot_contain_nul():
    assert web.post("/api/v1/auth/login", json={"email": "a\x00@example.com", "password": "synthetic password"}).status_code == 422


@pytest.mark.parametrize("change", [
    {"name": "a\x00b"},
    {"amount": "0"},
    {"amount": "1E+999999"},
    {"amount": "1.111"},
    {"variance_pct": "1.111"},
    {"recurrence": {"kind": "WEEKLY", "anchor": "0001-01-01"}},
    {"recurrence": {"kind": "ONCE", "anchor": "9999-12-31"}},
])
def test_extreme_bills_are_refused(plan, change):
    assert web.post(f"{plan}/bills", json={**BILL, **change}).status_code == 422


@pytest.mark.parametrize("change", [{"as_of": "9999-12-31"}, {"starting_balance": "1E+999999"}, {"starting_balance": "-1E+999999"}])
def test_extreme_plans_are_refused(plan, change):
    assert web.post("/api/v1/accounts", json={"starting_balance": "0", "as_of": "2025-06-13", **change}).status_code == 422


@pytest.mark.parametrize("change", [{"occurrence_date": "1899-12-31"}, {"new_date": "2101-01-01"}, {"item_id": 2**31}])
def test_extreme_moves_are_refused(plan, change):
    move = {"item_id": 1, "occurrence_date": "2025-06-16", "new_date": "2025-06-20", **change}
    assert web.post(f"{plan}/overrides", json=move).status_code == 422
    assert web.delete(f"{plan}/bills/{2**70}").status_code == 422


def test_ordinary_values_are_accepted(plan):
    bill = {**BILL, "amount": "999999999999.99", "variance_pct": "12.50", "recurrence": {"kind": "MONTHLY", "anchor": "1995-03-01"}}
    assert web.post(f"{plan}/bills", json=bill).status_code == 200
    assert len(web.get(f"{plan}/projection").json()) == 90


def test_the_number_of_saved_things_is_limited(plan, monkeypatch):
    monkeypatch.setattr(api, "MAX_ITEMS", 2)
    monkeypatch.setattr(api, "MAX_OVERRIDES", 1)
    monkeypatch.setattr(api, "MAX_ACCOUNTS", 1)
    movable = {**BILL, "flexibility": "FLEXIBLE"}
    bill_id = web.post(f"{plan}/bills", json=movable).json()["id"]
    income = {"name": "Pay", "amount": "1", "recurrence": BILL["recurrence"]}
    assert [web.post(f"{plan}/incomes", json=income).status_code for _ in range(2)] == [200, 409]
    assert web.post(f"{plan}/bills", json=BILL).status_code == 409
    assert web.put(f"{plan}/bills/{bill_id}", json=movable).status_code == 200  # Editing still works at the limit.
    moves = [web.post(f"{plan}/overrides", json={"item_id": bill_id, "occurrence_date": f"2025-06-{day}", "new_date": "2025-06-20"}) for day in (16, 17)]
    assert [move.status_code for move in moves] == [200, 409]
    again = {"item_id": bill_id, "occurrence_date": "2025-06-16", "new_date": "2025-06-23"}
    assert web.post(f"{plan}/overrides", json=again).status_code == 200  # Changing a saved move adds nothing.
    assert web.post("/api/v1/accounts", json={"starting_balance": "0", "as_of": "2025-06-13"}).status_code == 409


def test_horizons_and_repeated_optimizations_are_limited(plan, monkeypatch):
    assert web.get(f"{plan}/projection?horizon_days=90").status_code == 200
    assert web.get(f"{plan}/projection?horizon_days=91").status_code == 422
    assert web.get(f"{plan}/projection?horizon_days=0").status_code == 422
    assert web.get(f"{plan}/optimization?horizon_days=91").status_code == 422
    monkeypatch.setattr(api, "OPTIMIZATIONS_PER_MINUTE", 2)
    assert [web.get(f"{plan}/optimization").status_code for _ in range(3)] == [200, 200, 429]


def test_calculations_are_limited_for_each_network(plan, monkeypatch):
    monkeypatch.setattr(api, "CALCULATIONS_PER_MINUTE", 2)
    assert [web.get(f"{plan}/{kind}").status_code for kind in ("projection", "optimization", "projection")] == [200, 200, 429]


def test_one_network_cannot_fill_the_calculation_queue():
    queue = api.CalculationQueue()
    release, limit = Event(), queue.MAX_WAITING_PER_NETWORK

    def calculate(network):
        with queue.turn(network):
            return release.wait(10)

    with ThreadPoolExecutor(limit + 1) as pool:
        waiting = [pool.submit(calculate, "one") for _ in range(limit)]
        while queue._waiting["one"] < limit:
            pass
        with pytest.raises(api.HTTPException) as refused:
            calculate("one")
        assert refused.value.status_code == 503
        waiting.append(pool.submit(calculate, "two"))  # Someone else still gets a place.
        release.set()
        assert all(result.result() for result in waiting)
    assert not queue._waiting


def test_a_failed_calculation_does_not_block_the_queue():
    queue = api.CalculationQueue()
    with pytest.raises(ZeroDivisionError), queue.turn("one"):
        raise ZeroDivisionError
    assert not queue._turn.locked() and not queue._waiting


def test_the_queue_has_a_total_limit(monkeypatch):
    queue = api.CalculationQueue()
    monkeypatch.setattr(queue, "MAX_WAITING", 1)
    started = perf_counter()
    with queue.turn("one"):
        with pytest.raises(api.HTTPException), queue.turn("two"):
            pass
    assert perf_counter() - started < 5  # Refused at once, not after waiting for a turn.


@pytest.mark.parametrize("kind", ["projection", "optimization"])
def test_calculations_use_the_queue_under_the_visitors_network(plan, monkeypatch, kind):
    monkeypatch.setattr(api, "settings", replace(api.settings, client_ip_header="X-Client-IP"))
    monkeypatch.setattr(api.calculations, "MAX_SECONDS", 0.01)
    with api.calculations.turn("another visitor"):
        assert web.get(f"{plan}/{kind}").status_code == 503
    monkeypatch.setattr(api.calculations, "MAX_WAITING_PER_NETWORK", 1)
    with api.calculations.turn("203.0.113.7"):
        started = perf_counter()
        monkeypatch.setattr(api.calculations, "MAX_SECONDS", 5)
        assert web.get(f"{plan}/{kind}", headers={"X-Client-IP": "203.0.113.7"}).status_code == 503
        assert perf_counter() - started < 4  # Refused because of the network, not after waiting for a turn.


def test_a_calculation_gives_up_instead_of_waiting_forever(monkeypatch):
    queue = api.CalculationQueue()
    monkeypatch.setattr(queue, "MAX_SECONDS", 0.01)
    with queue.turn("one"):
        with pytest.raises(api.HTTPException), queue.turn("two"):
            pass
    with queue.turn("two"):
        pass


def _best_move(account, incomes, bills, days, overrides):
    """The slow, obvious way: recalculate the whole projection for every possible move."""
    def score(moved):
        closings = [day.closing_balance for day in project(account, incomes, bills, days, moved)]
        return min(closings), -sum(closing < 0 for closing in closings)

    best, best_move, end = score(overrides), None, account.as_of + timedelta(days=days - 1)
    for bill in bills:
        for occurrence in expand_recurrence(bill.recurrence, account.as_of, end):
            for day in allowed_bill_dates(bill, occurrence):
                if account.as_of <= day <= end:
                    move = BillOccurrenceOverride(bill.name, occurrence, day, bill.item_id)
                    result = score((move, *overrides))  # The first match wins.
                    if result > best:
                        best, best_move = result, move
    return best_move, best


def test_the_fast_optimizer_finds_the_same_moves():
    random.seed(3)
    as_of, moved = date(2025, 5, 20), 0
    for _ in range(400):
        days = random.choice([10, 30, 45])
        bills = [
            Bill(random.choice("ab"), Decimal(random.randrange(1, 40) * 10), RecurrenceRule(random.choice(list(RecurrenceType)), as_of + timedelta(days=random.randrange(days))), random.choice(list(Flexibility)), item_id=number)
            for number in range(1, 4)
        ]
        income = IncomeSource("Pay", Decimal(400), RecurrenceRule(RecurrenceType.BIWEEKLY, as_of + timedelta(days=random.randrange(14))))
        overrides = tuple(  # Some land outside the projection, and some replace each other.
            BillOccurrenceOverride(bill.name, bill.recurrence.anchor, as_of + timedelta(days=random.randrange(-20, days + 20)), bill.item_id)
            for bill in bills for _ in range(random.randrange(3))
        )
        account = Account(Decimal(random.randrange(0, 500)), as_of)
        result = optimize_schedule(account, [income], bills, days, overrides)
        if result.before_negative_days == 0:
            assert not result.moves
            continue
        expected = []
        while len(expected) < MAX_MOVES:
            move, (minimum, negative) = _best_move(account, [income], bills, days, overrides)
            if move is None:
                break
            expected.append((move.bill_name, move.occurrence_date, move.new_date))
            overrides = (move, *overrides)
            if negative == 0:
                break
        assert [(move.bill_name, move.original_date, move.new_date) for move in result.moves] == expected
        assert (result.after_min_balance, -result.after_negative_days) == (minimum, negative)
        moved += len(expected) > 1
    assert moved > 5


def test_two_payments_on_one_date_are_moved_together():
    """In February the 30th and 31st are both the 28th, and one move covers both payments."""
    random.seed(5)
    as_of, moved = date(2027, 2, 1), 0
    twice = Bill("Loan", Decimal(100), RecurrenceRule(RecurrenceType.SEMI_MONTHLY, as_of, 30, 31), Flexibility.FLEXIBLE, item_id=1)
    for _ in range(100):
        days = [as_of + timedelta(days=random.randrange(28)) for _ in range(4)]
        other = Bill("Car", Decimal(random.randrange(5, 30) * 10), RecurrenceRule(RecurrenceType.ONCE, days[0]), Flexibility.FLEXIBLE, item_id=2)
        incomes = [IncomeSource("Pay", Decimal(random.randrange(5, 30) * 10), RecurrenceRule(RecurrenceType.ONCE, day)) for day in days[1:3]]
        overrides = (BillOccurrenceOverride("Loan", date(2027, 2, 28), days[3], 1),)
        account = Account(Decimal(100), as_of)
        result = optimize_schedule(account, incomes, [twice, other], 28, overrides)
        if result.before_negative_days:
            move, score = _best_move(account, incomes, [twice, other], 28, overrides)
            found = result.moves[0] if result.moves else None
            assert (found and (found.bill_name, found.original_date, found.new_date)) == (move and (move.bill_name, move.occurrence_date, move.new_date))
            if found:
                assert (found.after_min_balance, -found.after_negative_days) == score
                moved += 1
    assert moved > 5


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
    result = optimize_schedule(Account(Decimal(500), as_of), [income], bills, api.MAX_HORIZON_DAYS)
    assert 0 < len(result.moves) <= MAX_MOVES
    assert perf_counter() - started < 20  # About one second. Recalculating every projection took many minutes.
