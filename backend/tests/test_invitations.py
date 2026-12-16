import json
from dataclasses import replace
from datetime import date

import pytest
from fastapi.testclient import TestClient

import backend.api as api
import backend.auth as auth
from backend.settings import Settings
from backend.storage import ScenarioStore


web = TestClient(api.app)
INVITED = "invited@example.com"
STRANGER = "stranger@example.com"
PASSWORD = "synthetic password"
PRODUCTION = {
    "ENVIRONMENT": "production",
    "AUTH_SECRET": "synthetic-secret-that-is-long-enough",
    "RESEND_API_KEY": "synthetic",
    "EMAIL_FROM": "a@example.com",
    "WEB_URL": "https://app.example.com",
    "VERIFY_EMAIL": "true",
    "DATABASE_URL": "postgresql://synthetic@localhost/synthetic",
    "CLIENT_IP_HEADER": "CF-Connecting-IP",
}


@pytest.fixture(autouse=True)
def outbox(tmp_path, monkeypatch):
    auth.auth_rate_limiter.clear()
    path = tmp_path / "outbox.jsonl"
    path.touch()
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "invitations.sqlite")))
    _configure(monkeypatch, email_outbox=str(path), resend_api_key=None, verify_email=True, invited_emails=frozenset({INVITED}))
    return path


def _configure(monkeypatch, **changes):
    monkeypatch.setattr(api, "settings", replace(api.settings, **changes))


def _sent(outbox) -> list[dict]:
    return [json.loads(line) for line in outbox.read_text(encoding="utf-8").splitlines()]


def _ask(email):
    return web.post("/api/v1/auth/sign-up", json={"email": email})


def _confirm(email):
    token = auth.create_sign_up_token(email, api.settings.auth_secret)
    return web.post("/api/v1/auth/sign-up/confirm", json={"token": token, "password": PASSWORD})


def test_only_invited_addresses_get_a_link(outbox):
    assert web.get("/api/v1/auth/options").json()["invite_only"] is True
    stranger, invited = _ask(STRANGER), _ask(" Invited@Example.com ")
    assert (stranger.status_code, stranger.json()) == (invited.status_code, invited.json()) == (202, {"status": "accepted"})
    assert [message["to"] for message in _sent(outbox)] == [[INVITED]]


def test_a_link_stops_working_when_the_invitation_is_withdrawn():
    assert _confirm(STRANGER).status_code == 400
    assert api.store.get_user_by_email(STRANGER) is None
    assert _confirm(INVITED).status_code == 200


def test_people_with_accounts_are_not_affected(outbox, monkeypatch):
    _confirm(INVITED)
    _configure(monkeypatch, invited_emails=frozenset())
    assert web.post("/api/v1/auth/login", json={"email": INVITED, "password": PASSWORD}).status_code == 200
    web.post("/api/v1/auth/password-reset", json={"email": INVITED})
    _ask(INVITED)
    assert ["#reset=" in message["text"] for message in _sent(outbox)] == [True, False]
    assert "already have" in _sent(outbox)[1]["subject"]


def test_the_sample_plan_can_be_turned_off(monkeypatch):
    ask = {"as_of": date.today().isoformat()}
    assert web.post("/api/v1/auth/demo", json=ask).status_code == 200
    _configure(monkeypatch, sample_data=False)
    assert web.get("/api/v1/auth/options").json()["sample_data"] is False
    assert web.post("/api/v1/auth/demo", json=ask).status_code == 404


def _settings(monkeypatch, **environment):
    for name, value in environment.items():
        monkeypatch.setenv(name, value)
    return Settings.from_environment()


@pytest.mark.parametrize("name", ["production", " Production ", "prod"])
def test_production_is_closed_unless_opened_on_purpose(monkeypatch, name):
    closed = _settings(monkeypatch, **{**PRODUCTION, "ENVIRONMENT": name})
    assert closed.invited_emails == frozenset() and not closed.can_sign_up(INVITED) and not closed.sample_data
    opened = _settings(monkeypatch, SIGN_UP="open", SAMPLE_DATA="true")
    assert opened.can_sign_up(STRANGER) and opened.sample_data


@pytest.mark.parametrize("environment", ["staging", "aws-demo"])
def test_other_environments_stay_open(monkeypatch, environment):
    staging = _settings(monkeypatch, ENVIRONMENT=environment, AUTH_SECRET=PRODUCTION["AUTH_SECRET"])
    assert staging.can_sign_up(STRANGER) and staging.sample_data


@pytest.mark.parametrize(("name", "value", "message"), [
    ("DATABASE_URL", "", "DATABASE_URL"),
    ("CLIENT_IP_HEADER", " ", "CLIENT_IP_HEADER"),
    ("AUTH_SECRET", "x", "AUTH_SECRET"),
    ("AUTH_SECRET", "local-development-auth-secret-32-bytes", "AUTH_SECRET"),
    ("AUTH_SECRET", "replace-with-a-long-random-secret", "AUTH_SECRET"),
])
def test_production_refuses_unsafe_settings(monkeypatch, name, value, message):
    with pytest.raises(ValueError, match=message) as refused:
        _settings(monkeypatch, **{**PRODUCTION, name: value})
    assert not value.strip() or value not in str(refused.value).split()


def test_open_production_still_needs_verified_addresses(monkeypatch):
    with pytest.raises(ValueError, match="VERIFY_EMAIL=true is required"):
        _settings(monkeypatch, **{**PRODUCTION, "SIGN_UP": "open", "VERIFY_EMAIL": "false"})


def test_the_list_accepts_commas_and_line_breaks(monkeypatch):
    listed = _settings(monkeypatch, **PRODUCTION, INVITED_EMAILS=" A@Example.com, b@example.com\nc@example.com,, ")
    assert listed.invited_emails == {"a@example.com", "b@example.com", "c@example.com"}


@pytest.mark.parametrize("entry", ["b.example.com", "*@example.com", "'b@example.com", "a..b@example.com"])
def test_a_mistyped_invitation_is_reported_without_the_address(monkeypatch, entry):
    with pytest.raises(ValueError, match="entry 2") as refused:
        _settings(monkeypatch, **PRODUCTION, INVITED_EMAILS=f"a@example.com, {entry}")
    assert entry not in str(refused.value)
