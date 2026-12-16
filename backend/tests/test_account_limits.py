import json
from dataclasses import replace
from itertools import count
from time import monotonic

import pytest
from fastapi.testclient import TestClient

import backend.api as api
import backend.auth as auth
from backend.settings import Settings
from backend.storage import ScenarioStore


web = TestClient(api.app)
EMAIL, UNKNOWN = "owner@example.com", "nobody@example.com"
PASSWORD, NEW = "synthetic password", "new synthetic password"
REAL_LIMIT = api.SIGN_INS_PER_ADDRESS_PER_HOUR  # The tests use a lower one.
HOME, AWAY = "203.0.113.1", "203.0.113.2"


@pytest.fixture(autouse=True)
def outbox(tmp_path, monkeypatch):
    path = tmp_path / "outbox.jsonl"
    path.touch()
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "account-limits.sqlite")))
    monkeypatch.setattr(api, "settings", replace(api.settings, email_outbox=str(path), resend_api_key=None, client_ip_header="X-Client-IP"))
    monkeypatch.setattr(api, "SIGN_INS_PER_ADDRESS_PER_HOUR", 3)
    monkeypatch.setattr(auth.bcrypt, "gensalt", lambda salt=auth.bcrypt.gensalt(4): salt)  # Fast.
    return path


@pytest.fixture
def strangers():
    """A different network for every request."""
    return (f"198.51.{number // 250}.{number % 250 + 1}" for number in count())


@pytest.fixture
def later(monkeypatch):
    return lambda seconds: monkeypatch.setattr(auth, "monotonic", lambda: monotonic() + seconds)


def _post(path, network, **body):
    return web.post(f"/api/v1/auth/{path}", json=body, headers={"X-Client-IP": network})


def _login(password, network, email=EMAIL):
    return _post("login", network, email=email, password=password)


def _answer(response):
    return response.status_code, response.json(), response.headers.get("retry-after"), response.headers.get("www-authenticate")


def _sent(outbox) -> list[dict]:
    return [json.loads(line) for line in outbox.read_text(encoding="utf-8").splitlines()]


def _verify_email(monkeypatch):
    monkeypatch.setattr(api, "settings", replace(api.settings, verify_email=True))


def test_guesses_from_many_networks_add_up_and_known_and_unknown_addresses_look_the_same(strangers, monkeypatch):
    _post("register", HOME, email=EMAIL, password=PASSWORD)
    work = []
    check = auth.bcrypt.checkpw
    monkeypatch.setattr(auth.bcrypt, "checkpw", lambda *details: work.append(1) or check(*details))
    known, unknown = ([_answer(_login("wrong password", next(strangers), email)) for _ in range(5)] for email in (EMAIL, UNKNOWN))
    assert known == unknown
    assert [answer[0] for answer in known] == [401, 401, 401, 429, 429]
    assert len(work) == 10  # One password check for every attempt, limited or not.
    # The right password is not confirmed to a stranger, and a wrong one at the owner's network shows nothing new.
    assert _answer(_login(PASSWORD, AWAY)) == _answer(_login("wrong password", HOME)) == known[-1]


def test_the_owner_can_still_sign_in_where_they_have_before(strangers):
    _post("register", HOME, email=EMAIL, password=PASSWORD)
    assert _login(PASSWORD, AWAY).status_code == 200
    while _login("wrong password", next(strangers)).status_code != 429:
        pass
    assert [_login(PASSWORD, network).status_code for network in (HOME, AWAY, next(strangers))] == [200, 200, 429]


def test_a_password_reset_is_a_way_back_in_while_limited(outbox, strangers):
    _post("register", HOME, email=EMAIL, password=PASSWORD)
    while _login("wrong password", next(strangers)).status_code != 429:
        pass
    assert _post("password-reset", AWAY, email=EMAIL).status_code == 202
    token = _sent(outbox)[0]["text"].split("#reset=")[1].split()[0]
    assert _post("password-reset/confirm", AWAY, token=token, password=NEW).status_code == 204
    assert _login(NEW, next(strangers)).status_code == 429  # The guessing is still limited.
    assert _login(NEW, AWAY).status_code == 200


def test_the_sign_in_limit_expires(strangers, later):
    _post("register", HOME, email=EMAIL, password=PASSWORD)
    for _ in range(4):
        _login("wrong password", next(strangers))
    later(3590)
    assert _login(PASSWORD, AWAY).status_code == 429
    later(3610)
    assert _login(PASSWORD, AWAY).status_code == 200


def test_one_network_cannot_use_up_an_address():
    assert Settings.auth_rate_limit_max_attempts * 3600 / Settings.auth_rate_limit_window_seconds < REAL_LIMIT


def test_familiar_networks_are_bounded_for_each_person_and_in_total(monkeypatch):
    familiar = auth.FamiliarNetworks()
    monkeypatch.setattr(familiar, "MAX_USERS", 2)
    monkeypatch.setattr(familiar, "MAX_NETWORKS", 2)
    for user_id, network in ((1, "a"), (2, "a"), (2, "b"), (2, "a"), (2, "c")):
        familiar.add(user_id, network)
    assert [familiar.knows(2, network) for network in "abc"] == [True, False, True]
    assert familiar.knows(1, "a")  # Not pushed out by the other person's networks.
    familiar.add(3, "a")
    assert not familiar.knows(1, "a") and familiar.knows(2, "a")


def test_a_refused_attempt_counts_against_nothing():
    limiter = auth.AuthRateLimiter()
    assert limiter.allow("total", "email", 1, 60)
    assert not limiter.allow_all(("a", "email", 1, 60), ("total", "email", 1, 60))
    assert limiter.allow("a", "email", 1, 60)


@pytest.mark.parametrize("password", ["password", "Password1", "12345678", "QWERTY123"])
def test_common_passwords_are_refused_wherever_one_is_set(outbox, monkeypatch, password):
    refused = [_post("register", HOME, email=EMAIL, password=password)]
    _post("register", HOME, email=EMAIL, password=PASSWORD)
    _post("password-reset", HOME, email=EMAIL)
    reset = _sent(outbox)[0]["text"].split("#reset=")[1].split()[0]
    refused.append(_post("password-reset/confirm", HOME, token=reset, password=password))
    _verify_email(monkeypatch)
    sign_up = auth.create_sign_up_token("new@example.com", api.settings.auth_secret)
    refused.append(_post("sign-up/confirm", HOME, token=sign_up, password=password))
    for response in refused:
        assert response.status_code == 422
        assert response.json()["detail"][0]["msg"] == "This password is too common and easy to guess. Choose a different one"
        assert "input" not in response.json()["detail"][0]
    # Neither link was used up.
    assert _post("password-reset/confirm", HOME, token=reset, password=NEW).status_code == 204
    assert _post("sign-up/confirm", HOME, token=sign_up, password=NEW).status_code == 200


def test_an_existing_common_password_still_works():
    api.store.create_user(EMAIL, auth.hash_password("password1"))
    assert _login("password1", HOME).status_code == 200


def test_the_list_only_has_passwords_that_are_long_enough():
    assert len(auth._COMMON_PASSWORDS) > 8000
    assert all(len(password) >= 8 and password == password.lower() for password in auth._COMMON_PASSWORDS)


def test_an_address_gets_a_few_emails_a_day_and_the_answer_never_changes(outbox, strangers, later, monkeypatch):
    _post("register", HOME, email=EMAIL, password=PASSWORD)
    _verify_email(monkeypatch)

    def received():
        return sum(message["to"] == [EMAIL] for message in _sent(outbox))

    answers = []
    for hour in range(4):
        later(hour * 3601)
        for path in ("password-reset", "sign-up"):
            answers += [_answer(_post(path, next(strangers), email=email)) for email in [EMAIL] * 4 + [UNKNOWN]]
    assert all(answer == (202, {"status": "accepted"}, None, None) for answer in answers)
    assert received() == 2 * api.EMAILS_PER_ADDRESS_PER_DAY
    # Strangers have used up the resets, but the owner can still ask from home.
    _post("password-reset", HOME, email=EMAIL)
    assert received() == 2 * api.EMAILS_PER_ADDRESS_PER_DAY + 1
    later(4 * 3601 + api.DAY)
    _post("password-reset", next(strangers), email=EMAIL)
    assert received() == 2 * api.EMAILS_PER_ADDRESS_PER_DAY + 2


def test_the_daily_total_keeps_some_emails_for_resets(outbox, strangers, later, monkeypatch, caplog):
    monkeypatch.setattr(api, "EMAILS_PER_DAY", 4)
    monkeypatch.setattr(api, "SIGN_UP_EMAILS_PER_DAY", 2)
    people = [f"person{number}@example.com" for number in range(4)]
    for email in people:
        api.store.create_user(email, "unused")
    _verify_email(monkeypatch)

    def ask(path, emails):
        before = len(_sent(outbox))
        answers = [_answer(_post(path, next(strangers), email=email)) for email in emails]
        assert all(answer == (202, {"status": "accepted"}, None, None) for answer in answers)
        return len(_sent(outbox)) - before

    assert ask("sign-up", [f"new{number}@example.com" for number in range(4)]) == 2
    assert ask("password-reset", people) == 2
    assert "account email not sent: reset limit reached" in caplog.text
    assert "@example.com" not in caplog.text
    later(api.DAY + 10)
    assert ask("password-reset", people) == 4


def test_the_daily_total_fits_the_free_email_plan():
    assert api.SIGN_UP_EMAILS_PER_DAY < api.EMAILS_PER_DAY < 100
    assert api.EMAILS_PER_DAY * 31 <= 3000
