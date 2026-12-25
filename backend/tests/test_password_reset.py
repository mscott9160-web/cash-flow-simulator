import json
import secrets
from dataclasses import replace
from datetime import timedelta

import jwt
import pytest
from fastapi.testclient import TestClient

import backend.api as api
import backend.auth as auth
from backend.settings import Settings
from backend.storage import ScenarioStore


web = TestClient(api.app)
SECRET = secrets.token_hex(16)  # Never a committed value: the app accepts it.
EMAIL = "forgetful@example.com"
OLD, NEW = "old synthetic password", "new synthetic password"


@pytest.fixture(autouse=True)
def outbox(tmp_path, monkeypatch):
    auth.auth_rate_limiter.clear()
    path = tmp_path / "outbox.jsonl"
    path.touch()
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "reset.sqlite")))
    monkeypatch.setattr(api, "settings", replace(api.settings, email_outbox=str(path), resend_api_key=None))
    return path


def _sent(outbox) -> list[dict]:
    return [json.loads(line) for line in outbox.read_text(encoding="utf-8").splitlines()]


def _register(email=EMAIL) -> dict[str, str]:
    token = web.post("/api/v1/auth/register", json={"email": email, "password": OLD}).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def _ask(email=EMAIL):
    return web.post("/api/v1/auth/password-reset", json={"email": email})


def _link_token(message: dict) -> str:
    return message["text"].split("#reset=")[1].split()[0]


def _confirm(token: str, password=NEW):
    return web.post("/api/v1/auth/password-reset/confirm", json={"token": token, "password": password})


def _login(password: str):
    return web.post("/api/v1/auth/login", json={"email": EMAIL, "password": password})


def _create_account(headers):
    return web.post("/api/v1/accounts", json={"starting_balance": "1", "as_of": "2025-01-01"}, headers=headers)


def test_reset_changes_the_password_and_ends_existing_sign_ins(outbox):
    old_session = _register()
    account_id = _create_account(old_session).json()["id"]
    assert _ask(" Forgetful@Example.com ").status_code == 202
    (message,) = _sent(outbox)
    assert message["to"] == [EMAIL]

    assert _confirm(_link_token(message)).status_code == 204
    assert _login(OLD).status_code == 401
    assert web.get(f"/api/v1/accounts/{account_id}/export", headers=old_session).status_code == 401
    login = _login(NEW).json()
    assert login["account_id"] == account_id
    assert web.get(f"/api/v1/accounts/{account_id}/export", headers={"Authorization": f"Bearer {login['access_token']}"}).status_code == 200


def test_using_one_link_cancels_it_and_every_other_link(outbox):
    _register()
    _ask()
    _ask()
    first, second = [_link_token(message) for message in _sent(outbox)]
    assert _confirm(second).status_code == 204
    assert _confirm(second, "another password").status_code == 400
    assert _confirm(first, "another password").status_code == 400
    assert _login(NEW).status_code == 200


def test_expired_altered_and_wrong_kinds_of_token_are_rejected(outbox, monkeypatch):
    session = _register()["Authorization"].split()[1]
    monkeypatch.setattr(auth, "EMAIL_LINK_LIFETIME", timedelta(seconds=-1))
    _ask()
    expired = _link_token(_sent(outbox)[0])
    forged = jwt.encode({"sub": "1", "key": api.store.session_key(1), "aud": auth.RESET_AUDIENCE, "exp": 9999999999}, "x" * 32, algorithm="HS256")
    for token in (expired, forged, session, "", "not-a-token"):
        assert _confirm(token).status_code == 400
    assert _login(OLD).status_code == 200


def test_a_password_bcrypt_cannot_store_is_rejected(outbox):
    _register()
    _ask()
    assert _confirm(_link_token(_sent(outbox)[0]), "synthetic\0password").status_code == 422
    assert web.post("/api/v1/auth/register", json={"email": "nul@example.com", "password": "synthetic\0password"}).status_code == 422


def test_a_reset_link_is_not_a_sign_in(outbox):
    _register()
    _ask()
    assert _create_account({"Authorization": f"Bearer {_link_token(_sent(outbox)[0])}"}).status_code == 401


def test_unknown_and_sample_users_get_the_same_answer_and_no_email(outbox):
    _register()
    web.post("/api/v1/auth/demo", json={"as_of": api.datetime.now(api.timezone.utc).date().isoformat()})
    with api.store._connect() as connection:
        sample = connection.exec_driver_sql("SELECT email FROM users WHERE expires_at IS NOT NULL").scalar_one()
    known, unknown, demo = _ask(), _ask("nobody@example.com"), _ask(sample)
    assert (known.status_code, known.json()) == (unknown.status_code, unknown.json()) == (demo.status_code, demo.json())
    assert [message["to"] for message in _sent(outbox)] == [[EMAIL]]


def test_emails_are_limited_per_address_and_requests_per_visitor(outbox):
    _register()
    statuses = [_ask().status_code for _ in range(11)]
    assert statuses == [202] * 10 + [429]
    assert len(_sent(outbox)) == api.EMAILS_PER_ADDRESS
    # Whoever used up the limit, the owner can still get in with a link already sent.
    assert _confirm(_link_token(_sent(outbox)[0])).status_code == 204


def test_failures_are_hidden_from_the_visitor_and_logged_without_the_address(monkeypatch, caplog):
    _register()

    def fail(*_):
        raise OSError(f"could not reach {EMAIL}")

    monkeypatch.setattr(api, "send_email", fail)
    assert _ask().status_code == 202
    assert "account email failed: OSError" in caplog.text
    assert EMAIL not in caplog.text


def test_reset_says_so_when_email_is_not_set_up(monkeypatch):
    monkeypatch.setattr(api, "settings", replace(api.settings, email_outbox=None))
    assert _ask().status_code == 503


def _signed(claims: dict) -> str:
    return jwt.encode({"exp": 9999999999, **claims}, api.settings.auth_secret, algorithm="HS256")


def test_a_sign_in_without_the_users_key_is_refused():
    _register()
    for claims in ({"sub": "1"}, {"sub": "1", "ver": 0}, {"sub": "1", "key": ""}, {"sub": "1", "key": 0}, {"sub": "1", "key": "made-up"}):
        assert _create_account({"Authorization": f"Bearer {_signed(claims)}"}).status_code == 401, claims
    assert _create_account({"Authorization": f"Bearer {_signed({'sub': '1', 'key': api.store.session_key(1)})}"}).status_code == 200


def test_a_reset_link_without_the_users_key_is_refused():
    _register()
    for claims in ({"sub": "1"}, {"sub": "1", "ver": 0}, {"sub": "1", "key": ""}, {"sub": "1", "key": None}, {"sub": "1", "key": "made-up"}):
        assert _confirm(_signed({**claims, "aud": auth.RESET_AUDIENCE})).status_code == 400, claims
    assert _login(OLD).status_code == 200


def test_a_reset_gives_the_user_a_new_key_that_works_at_once(outbox):
    old_session = _register()
    old_key = api.store.session_key(1)
    _ask()
    _ask()
    first, second = [_link_token(message) for message in _sent(outbox)]
    assert _confirm(first).status_code == 204
    new_key = api.store.session_key(1)
    assert new_key and new_key != old_key
    assert _create_account(old_session).status_code == 401
    assert _confirm(first, "another password").status_code == 400  # Each link works once.
    assert _confirm(second, "another password").status_code == 400
    session = {"Authorization": f"Bearer {_login(NEW).json()['access_token']}"}
    assert _create_account(session).status_code == 200


def test_ending_sessions_signs_out_everywhere_and_the_next_sign_in_works(outbox):
    old_session = _register()
    _ask()
    link = _link_token(_sent(outbox)[0])
    old_key = api.store.session_key(1)
    assert api.store.end_sessions(1)
    assert api.store.session_key(1) not in (None, "", old_key)
    assert _create_account(old_session).status_code == 401
    assert _confirm(link).status_code == 400
    session = {"Authorization": f"Bearer {_login(OLD).json()['access_token']}"}  # The password did not change.
    assert _create_account(session).status_code == 200
    assert not api.store.end_sessions(999)


def test_resend_request(monkeypatch):
    sent = {}

    class Response:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return None

    def fake_urlopen(request, timeout):
        sent.update(url=request.full_url, key=request.get_header("Authorization"), body=json.loads(request.data), timeout=timeout)
        return Response()

    monkeypatch.setattr("backend.mailer.urlopen", fake_urlopen)
    monkeypatch.setattr(api, "settings", replace(api.settings, resend_api_key="synthetic-key", email_from="Cashflow <a@example.com>", web_url="https://app.example.com"))
    _register()
    _ask()
    assert sent["url"] == "https://api.resend.com/emails" and sent["key"] == "Bearer synthetic-key"
    assert sent["body"]["from"] == "Cashflow <a@example.com>" and sent["body"]["to"] == [EMAIL]
    assert "https://app.example.com/#reset=" in sent["body"]["text"]


@pytest.mark.parametrize("environment", [
    {"ENVIRONMENT": "staging", "AUTH_SECRET": SECRET, "RESEND_API_KEY": "synthetic", "WEB_URL": "https://app.example.com"},
    {"ENVIRONMENT": "staging", "AUTH_SECRET": SECRET, "RESEND_API_KEY": "synthetic", "EMAIL_FROM": "a@example.com"},
    {"ENVIRONMENT": "staging", "AUTH_SECRET": SECRET, "RESEND_API_KEY": "synthetic", "EMAIL_FROM": "a@example.com", "WEB_URL": "http://app.example.com"},
    {"ENVIRONMENT": "staging", "AUTH_SECRET": SECRET, "EMAIL_OUTBOX": "outbox.jsonl"},
    {"VERIFY_EMAIL": "true"},
    {"VERIFY_EMAIL": "yes", "EMAIL_OUTBOX": "outbox.jsonl"},
    {"SIGN_UP": "invited", "EMAIL_OUTBOX": "outbox.jsonl"},
    {"SIGN_UP": "closed", "VERIFY_EMAIL": "true", "EMAIL_OUTBOX": "outbox.jsonl"},
    {"INVITED_EMAILS": "a@example.com"},
    {"SAMPLE_DATA": "off"},
    {"ENVIRONMENT": "production", "AUTH_SECRET": SECRET},
])
def test_unsafe_account_settings_are_refused(monkeypatch, environment):
    for name, value in environment.items():
        monkeypatch.setenv(name, value)
    with pytest.raises(ValueError):
        Settings.from_environment()
