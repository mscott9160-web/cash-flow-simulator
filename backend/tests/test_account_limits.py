import gzip
import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime, timezone
from itertools import count
from pathlib import Path
from threading import Barrier
from time import monotonic
from urllib.error import HTTPError

import pytest
from fastapi.testclient import TestClient

import backend.api as api
import backend.auth as auth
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


def test_one_home_cannot_use_up_an_address(monkeypatch, later):
    assert (api.SIGN_INS_PER_ADDRESS_PER_HOME, REAL_LIMIT) == (40, 50)
    monkeypatch.setattr(api, "SIGN_INS_PER_ADDRESS_PER_HOME", 2)
    _post("register", HOME, email=EMAIL, password=PASSWORD)
    for email in (EMAIL, UNKNOWN):  # Every request comes from another /64 in the same /56.
        statuses = [_login("wrong password", f"2001:db8:0:{number:x}::1", email).status_code for number in range(5)]
        assert statuses == [401, 401, 429, 429, 429]
    assert _login(PASSWORD, "2001:db8:0:100::1").status_code == 200  # The next /56.
    later(3610)
    assert _login(PASSWORD, "2001:db8::1").status_code == 200


def test_a_successful_sign_in_does_not_use_up_the_limit(strangers):
    _post("register", HOME, email=EMAIL, password=PASSWORD)
    for _ in range(5):
        assert _login(PASSWORD, HOME).status_code == 200
    # Exactly what a stranger sees when the owner has not signed in.
    assert [_login("wrong password", next(strangers)).status_code for _ in range(4)] == [401, 401, 401, 429]
    assert _login(PASSWORD, HOME).status_code == 200  # Past the limit nothing was counted, so nothing is taken back.
    assert _login("wrong password", next(strangers)).status_code == 429


def test_simultaneous_guesses_cannot_slip_past_the_limit(strangers, monkeypatch):
    _post("register", HOME, email=EMAIL, password=PASSWORD)
    together, check = Barrier(6, timeout=20), auth.bcrypt.checkpw
    monkeypatch.setattr(auth.bcrypt, "checkpw", lambda *details: together.wait() >= 0 and check(*details))
    with ThreadPoolExecutor(6) as pool:
        statuses = [answer.status_code for answer in pool.map(lambda network: _login("wrong password", network), [next(strangers) for _ in range(6)])]
    assert sorted(statuses) == [401] * 3 + [429] * 3


def test_a_reset_forgets_earlier_familiar_networks(outbox, strangers):
    _post("register", HOME, email=EMAIL, password=PASSWORD)
    _post("password-reset", AWAY, email=EMAIL)
    token = _sent(outbox)[0]["text"].split("#reset=")[1].split()[0]
    assert _post("password-reset/confirm", AWAY, token=token, password=NEW).status_code == 204
    while _login("wrong password", next(strangers)).status_code != 429:
        pass
    assert [_login(NEW, network).status_code for network in (HOME, AWAY)] == [429, 200]


@pytest.mark.parametrize("whole_user", [True, False])
def test_deleting_an_account_forgets_its_networks(whole_user):
    headers = {"Authorization": f"Bearer {_post('register', HOME, email=EMAIL, password=PASSWORD).json()['access_token']}"}
    user_id = api.store.get_user_by_email(EMAIL)["id"]
    plan = web.post("/api/v1/accounts", json={"starting_balance": "1", "as_of": "2025-01-01"}, headers=headers).json()["id"]
    assert auth.familiar_networks.knows(user_id, HOME)
    assert web.delete("/api/v1/users/me" if whole_user else f"/api/v1/accounts/{plan}", headers=headers).status_code == 204
    assert not auth.familiar_networks.knows(user_id, HOME)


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


@pytest.mark.parametrize("password", ["password", "Password1", "12345678", "QWERTY123", "  Password1 "])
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


def test_outer_spaces_stay_part_of_a_saved_password():
    padded = f" {PASSWORD} "
    assert _post("register", HOME, email=EMAIL, password=padded).status_code == 200
    assert [_login(password, HOME).status_code for password in (PASSWORD, padded)] == [401, 200]


def test_the_list_has_no_repeats_and_comes_with_its_license():
    folder = Path(auth.__file__).parent  # The Docker image copies all of it.
    listed = gzip.decompress((folder / "common-passwords.txt.gz").read_bytes()).decode().splitlines()
    assert len(listed) == len(set(listed)) > 8000
    notice = (folder / "THIRD-PARTY-NOTICES.txt").read_text(encoding="utf-8")
    assert all(words in notice for words in ("Royce Williams", "Copyright (c) Django Software Foundation", "Redistributions in binary form", "POSSIBILITY OF SUCH DAMAGE"))


def test_the_list_only_has_passwords_that_are_long_enough():
    assert all(len(password) >= 8 and password == password.lower() for password in auth._COMMON_PASSWORDS)


def test_an_address_gets_two_emails_of_each_kind_and_the_answer_never_changes(outbox, strangers, monkeypatch):
    _post("register", HOME, email=EMAIL, password=PASSWORD)
    _verify_email(monkeypatch)
    answers = [
        _answer(_post(path, next(strangers), email=email))
        for path in ("password-reset", "sign-up") for email in [EMAIL] * 4 + [UNKNOWN]
    ]
    assert all(answer == (202, {"status": "accepted"}, None, None) for answer in answers)
    subjects = [message["subject"] for message in _sent(outbox) if message["to"] == [EMAIL]]
    assert len(subjects) == 4 and len(set(subjects)) == 2


@pytest.fixture
def clock(monkeypatch):
    """Moves every clock together: the limits, new links, and the check for expired links."""
    moved = [0.0]
    start = datetime.now(timezone.utc).replace(microsecond=999_999)  # Links drop the fraction, so this is the worst case.

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls.fromtimestamp(start.timestamp() + moved[0], tz)

    monkeypatch.setattr(auth, "monotonic", lambda: moved[0])
    monkeypatch.setattr(auth, "datetime", Clock)
    monkeypatch.setattr("jwt.api_jwt.datetime", Clock)
    return moved


@pytest.mark.parametrize(("send", "read", "marker"), [
    ("_send_password_reset", auth.read_reset_token, "#reset="),
    ("_send_sign_up", auth.read_sign_up_token, "#signup="),
])
@pytest.mark.parametrize("pause", [97, 3 * 3600, auth.EMAIL_LINK_HOURS * 3600])
def test_a_working_link_always_exists_during_a_sustained_attack(monkeypatch, clock, send, read, marker, pause):
    links = []
    monkeypatch.setattr(api, "send_email", lambda settings, to, subject, body: links.append(body.split(marker)[1].split()[0]))
    if marker == "#reset=":
        api.store.create_user(EMAIL, "unused")
    while clock[0] < 30 * 3600:
        before = links[-1:]
        getattr(api, send)(EMAIL)
        # Links already there must also outlast the delivery of a new one.
        assert all(read(link, api.settings.auth_secret) for link in before)
        clock[0] += 60
        assert any(read(link, api.settings.auth_secret) for link in links[-2:])
        clock[0] += pause - 60
    assert len(links) <= 2 * (30 / auth.EMAIL_LINK_HOURS + 1)


def test_the_limit_never_outlasts_the_link(clock, outbox):
    api.store.create_user(EMAIL, "unused")
    for _ in range(3):
        api._send_password_reset(EMAIL)
    oldest = _sent(outbox)[0]["text"].split("#reset=")[1].split()[0]
    window = auth.EMAIL_LINK_HOURS * 3600
    clock[0] = window - 1
    api._send_password_reset(EMAIL)
    assert len(_sent(outbox)) == 2  # Still held back.
    clock[0] = window
    api._send_password_reset(EMAIL)
    assert len(_sent(outbox)) == 3
    clock[0] = window + 240  # The new email can take minutes to arrive, and the oldest link still works.
    assert auth.read_reset_token(oldest, api.settings.auth_secret)
    clock[0] = window + 301
    assert auth.read_reset_token(oldest, api.settings.auth_secret) is None


def test_emails_say_how_long_their_links_last(outbox, monkeypatch):
    _post("register", HOME, email=EMAIL, password=PASSWORD)
    _verify_email(monkeypatch)
    _post("password-reset", HOME, email=EMAIL)
    _post("sign-up", HOME, email=UNKNOWN)
    assert all("within 6 hours" in message["text"] for message in _sent(outbox))


def test_an_email_that_was_not_sent_does_not_count_toward_the_address(outbox, monkeypatch):
    api.store.create_user(EMAIL, "unused")
    with monkeypatch.context() as failing:
        failing.setattr(api, "send_email", lambda *_: 1 / 0)
        for _ in range(3):
            assert _post("password-reset", HOME, email=EMAIL).status_code == 202
    with monkeypatch.context() as full:
        full.setattr(api, "EMAILS_PER_DAY", 0)
        for _ in range(3):
            _post("password-reset", HOME, email=EMAIL)
    _post("password-reset", HOME, email=EMAIL)
    assert len(_sent(outbox)) == 1


@pytest.mark.parametrize(("error", "tried"), [
    (HTTPError("https://mail.example.com", 422, "refused", {}, None), 10),  # Nothing was sent, so nothing counts.
    (TimeoutError(), 3 + 2),  # Three more chances, then the address's own limit.
    (HTTPError("https://mail.example.com", 503, "unavailable", {}, None), 3 + 2),  # It may have been sent.
])
def test_failed_sends_for_one_address_cannot_use_up_the_total(outbox, monkeypatch, error, tried):
    monkeypatch.setattr(api, "EMAILS_PER_DAY", 6)
    for email in (EMAIL, "other@example.com"):
        api.store.create_user(email, "unused")
    attempts = []

    def fail(*_):
        attempts.append(1)
        raise error

    with monkeypatch.context() as failing:
        failing.setattr(api, "send_email", fail)
        for _ in range(10):
            api._without_details(api._send_password_reset, EMAIL)
    assert len(attempts) == tried
    api._send_password_reset("other@example.com")
    assert len(_sent(outbox)) == 1


def test_refused_sign_up_emails_do_not_count_toward_either_total(outbox, monkeypatch):
    _verify_email(monkeypatch)
    monkeypatch.setattr(api, "SIGN_UP_EMAILS_PER_DAY", 1)
    with monkeypatch.context() as failing:
        failing.setattr(api, "send_email", lambda *_: (_ for _ in ()).throw(HTTPError("https://mail.example.com", 422, "refused", {}, None)))
        api._without_details(api._send_sign_up, EMAIL)
    api._send_sign_up(EMAIL)
    assert len(_sent(outbox)) == 1


def test_repeated_resets_cannot_use_up_the_total(outbox, later):
    api.store.create_user(EMAIL, "unused")

    def reset_often():
        before = len(_sent(outbox))
        for _ in range(8):
            api._send_password_reset(EMAIL)
            _post("password-reset/confirm", HOME, token=_sent(outbox)[-1]["text"].split("#reset=")[1].split()[0], password=NEW)
        return len(_sent(outbox)) - before

    assert reset_often() == 3 + 2
    auth.auth_rate_limiter.clear()
    later(api.DAY + 10)
    assert reset_often() == 3 + 2


def test_a_password_change_during_a_request_does_not_leave_a_cancelled_link(outbox, monkeypatch):
    user_id, _ = api.store.create_user(EMAIL, "unused")
    allow_all = auth.email_limiter.allow_all

    def change_password_then_count(*limits):
        if limits[0][1] == "reset":
            assert api.store.reset_password(user_id, api.store.session_key(user_id), "changed")
        return allow_all(*limits)

    monkeypatch.setattr(auth.email_limiter, "allow_all", change_password_then_count)
    api._send_password_reset(EMAIL)
    token = _sent(outbox)[0]["text"].split("#reset=")[1].split()[0]
    assert _post("password-reset/confirm", HOME, token=token, password=NEW).status_code == 204


def test_unknown_sample_and_just_deleted_users_count_nothing(outbox, monkeypatch):
    _post("demo", HOME, as_of=datetime.now(timezone.utc).date().isoformat())
    with api.store._connect() as connection:
        sample = connection.exec_driver_sql("SELECT email FROM users").scalar_one()
    answers = [_answer(_post("password-reset", HOME, email=email)) for email in (UNKNOWN, sample)]
    api.store.create_user(EMAIL, "unused")
    answers.append(_answer(_post("password-reset", HOME, email=EMAIL)))
    assert answers == [(202, {"status": "accepted"}, None, None)] * 3
    assert {key for key, _ in auth.email_limiter._attempts} == {EMAIL, "everyone"}
    messages = iter([("Subject", "Body"), None])  # Deleted while the request was being counted.
    api._email_link("reset", EMAIL, lambda _: next(messages))
    assert [len(times) for times in auth.email_limiter._attempts.values()] == [1, 1]
    assert len(_sent(outbox)) == 1


def test_a_reset_allows_new_links_because_the_old_ones_stop_working(outbox):
    _post("register", HOME, email=EMAIL, password=PASSWORD)
    for _ in range(3):
        _post("password-reset", AWAY, email=EMAIL)
    links = [message["text"].split("#reset=")[1].split()[0] for message in _sent(outbox)]
    assert _post("password-reset/confirm", HOME, token=links[1], password=NEW).status_code == 204
    _post("password-reset", HOME, email=EMAIL)
    assert len(_sent(outbox)) == 3


def test_plus_addresses_share_a_limit_but_not_an_account(outbox, strangers, monkeypatch):
    _verify_email(monkeypatch)
    for tag in ("+a", "+b", "+c", "", "", ""):  # The tags come first, and cannot hold back the plain address.
        _post("sign-up", next(strangers), email=f"person{tag}@example.com")
    expected = [[f"person{tag}@example.com"] for tag in ("+a", "+b", "", "")]
    assert [message["to"] for message in _sent(outbox)] == expected
    for tag in ("+a", "+b", "+c", ""):
        api.store.create_user(f"person{tag}@example.com", auth.hash_password(PASSWORD))
    for tag in ("+a", "+b", "+c", "", "", ""):
        _post("password-reset", next(strangers), email=f"person{tag}@example.com")
    assert [message["to"] for message in _sent(outbox)] == expected * 2
    for _ in range(4):
        tagged = _login("wrong password", AWAY, "person+a@example.com").status_code
    assert tagged == 429
    assert _login(PASSWORD, AWAY, "person@example.com").status_code == 200  # Sign-in limits are separate too.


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
    assert "reset email not sent: daily limit for the whole service" in caplog.text
    assert "limit for one address" not in caplog.text
    caplog.clear()
    for _ in range(3):
        _post("sign-up", HOME, email="person0@example.com")
    assert "sign-up email not sent: daily limit for the whole service" in caplog.text
    assert "@example.com" not in caplog.text
    later(api.DAY + 10)
    caplog.clear()
    assert ask("password-reset", [people[0]] * 3) == 2
    assert "reset email not sent: limit for one address" in caplog.text and "whole service" not in caplog.text


def test_the_daily_total_fits_the_free_email_plan():
    assert api.SIGN_UP_EMAILS_PER_DAY < api.EMAILS_PER_DAY < 100
    assert api.EMAILS_PER_DAY * 31 <= 3000


def test_the_network_of_an_emailed_sign_up_is_remembered(outbox, monkeypatch):
    _verify_email(monkeypatch)
    token = auth.create_sign_up_token(EMAIL, api.settings.auth_secret)
    assert _post("sign-up/confirm", HOME, token=token, password=PASSWORD).status_code == 200
    strangers = (f"203.0.113.{number}" for number in range(100, 200))
    while (limited := _login("wrong password", next(strangers))).status_code != 429:
        pass
    assert limited.headers["retry-after"] == "3600"
    assert _login(PASSWORD, HOME).status_code == 200
