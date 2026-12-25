from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

import backend.api as api
from backend.auth import auth_rate_limiter
from backend.core.models import Account
from backend.core.optimizer import optimize_schedule
from backend.demo import sample_plan
from backend.storage import ScenarioStore

web = TestClient(api.app)
TODAY = datetime.now(timezone.utc).date()


@pytest.fixture(autouse=True)
def store(tmp_path, monkeypatch):
    auth_rate_limiter.clear()
    store = ScenarioStore(str(tmp_path / "demo.sqlite"))
    monkeypatch.setattr(api, "store", store)
    yield store
    auth_rate_limiter.clear()


def _start():
    response = web.post("/api/v1/auth/demo", json={"as_of": TODAY.isoformat()})
    assert response.status_code == 200
    body = response.json()
    return body["account_id"], {"Authorization": f"Bearer {body['access_token']}"}


def test_sample_plan_tells_the_same_story_on_every_start_date():
    # Paydays that would land on a holiday, or just after the bill's month has ended.
    awkward = [date(2026, 6, 10), date(2026, 12, 16), date(2026, 12, 22), date(2027, 2, 20)]
    for as_of in [*awkward, *(date(2026, 1, 1) + timedelta(days=offset) for offset in range(0, 365 * 5, 11))]:
        result = optimize_schedule(*sample_plan(as_of), horizon_days=90)
        assert [move.bill_name for move in result.moves] == ["Car insurance"], as_of
        assert (result.before_min_balance, result.after_min_balance) == (Decimal("-475"), Decimal("85")), as_of
        assert (result.before_negative_days, result.after_negative_days) == (3, 0), as_of


def test_each_visitor_gets_a_private_copy_that_supports_apply_and_undo():
    first_id, first = _start()
    second_id, second = _start()
    assert first_id != second_id
    assert web.get(f"/api/v1/accounts/{first_id}/bills", headers=second).status_code == 404
    assert web.get(f"/api/v1/accounts/{first_id}/export", headers=first).json()["email"] is None

    move = web.get(f"/api/v1/accounts/{first_id}/optimization", headers=first).json()["moves"][0]
    bill = next(item for item in web.get(f"/api/v1/accounts/{first_id}/bills", headers=first).json() if item["name"] == move["bill_name"])
    override = web.post(f"/api/v1/accounts/{first_id}/overrides", headers=first, json={"item_id": bill["item_id"], "occurrence_date": move["original_date"], "new_date": move["new_date"]})
    assert override.status_code == 200
    assert web.get(f"/api/v1/accounts/{first_id}/optimization", headers=first).json()["before_negative_days"] == 0
    assert web.get(f"/api/v1/accounts/{second_id}/optimization", headers=second).json()["before_negative_days"] > 0
    assert web.delete(f"/api/v1/accounts/{first_id}/overrides/{override.json()['id']}", headers=first).status_code == 204
    assert web.get(f"/api/v1/accounts/{first_id}/optimization", headers=first).json()["before_negative_days"] > 0


def test_cleanup_removes_only_expired_sample_users(store):
    regular_id, _ = store.create_user("regular@example.com", "hash")
    regular_account = store.create_account(Account(Decimal("10"), TODAY), regular_id)
    account_id, _ = _start()
    now = datetime.now(timezone.utc)

    assert store.delete_expired_users(now + timedelta(hours=23), keep=500) == 0
    assert store.delete_expired_users(now + timedelta(hours=25), keep=500) == 1
    assert store.get_account(account_id) is None and store.list_items(account_id, "bill") == []
    assert store.get_account(regular_account, regular_id) is not None


def test_oldest_copies_make_room_when_the_limit_is_reached(store, monkeypatch):
    regular_id, _ = store.create_user("regular@example.com", "hash")
    monkeypatch.setattr(api, "MAX_DEMO_USERS", 2)
    accounts = [_start()[0] for _ in range(3)]
    assert [store.get_account(account_id) is not None for account_id in accounts] == [False, True, True]
    assert store.user_exists(regular_id)


def test_simultaneous_visitors_stay_within_the_limit(store, monkeypatch):
    monkeypatch.setattr(api, "MAX_DEMO_USERS", 3)
    monkeypatch.setattr(api, "settings", replace(api.settings, auth_rate_limit_max_attempts=100))
    with ThreadPoolExecutor(8) as pool:
        accounts = [account_id for account_id, _ in pool.map(lambda _: _start(), range(24))]
    assert sum(store.get_account(account_id) is not None for account_id in accounts) == 3


def test_a_failed_copy_leaves_nothing_behind(store):
    account, incomes, bills = sample_plan(TODAY)
    with pytest.raises(AttributeError):
        store.create_sample_user("broken@demo.invalid", datetime.now(timezone.utc), account, incomes, [*bills, None])
    assert store.get_user_by_email("broken@demo.invalid") is None


def test_demo_rejects_other_dates_password_sign_in_and_floods(store, monkeypatch):
    assert web.post("/api/v1/auth/demo", json={"as_of": "2020-01-01"}).status_code == 422
    store.create_sample_user("sample@demo.invalid", datetime.now(timezone.utc) + timedelta(hours=1), *sample_plan(TODAY))
    assert web.post("/api/v1/auth/login", json={"email": "sample@demo.invalid", "password": "any-password"}).status_code == 401
    auth_rate_limiter.clear()
    monkeypatch.setattr(api, "settings", replace(api.settings, auth_rate_limit_max_attempts=1))
    _start()
    assert web.post("/api/v1/auth/demo", json={"as_of": TODAY.isoformat()}).status_code == 429


def test_expired_copies_are_deleted_at_startup(store):
    user_id, _, _ = store.create_sample_user("old@demo.invalid", datetime.now(timezone.utc) - timedelta(minutes=1), *sample_plan(TODAY))
    with TestClient(api.app) as running:
        for _ in range(100):
            running.get("/health")
            if not store.user_exists(user_id):
                break
    assert not store.user_exists(user_id)
