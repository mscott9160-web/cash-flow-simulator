import json
from dataclasses import replace
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

import backend.api as api
import backend.auth as auth
from backend.storage import ScenarioStore


web = TestClient(api.app)
EMAIL = "newcomer@example.com"
PASSWORD = "synthetic password"


@pytest.fixture(autouse=True)
def outbox(tmp_path, monkeypatch):
    auth.auth_rate_limiter.clear()
    path = tmp_path / "outbox.jsonl"
    path.touch()
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "verify.sqlite")))
    monkeypatch.setattr(api, "settings", replace(api.settings, email_outbox=str(path), resend_api_key=None, verify_email=True))
    return path


def _sent(outbox) -> list[dict]:
    return [json.loads(line) for line in outbox.read_text(encoding="utf-8").splitlines()]


def _ask(email=EMAIL):
    return web.post("/api/v1/auth/sign-up", json={"email": email})


def _link_token(message: dict, kind="signup") -> str:
    return message["text"].split(f"#{kind}=")[1].split()[0]


def _confirm(token: str, password=PASSWORD):
    return web.post("/api/v1/auth/sign-up/confirm", json={"token": token, "password": password})


def _login(password=PASSWORD):
    return web.post("/api/v1/auth/login", json={"email": EMAIL, "password": password})


def test_the_account_is_created_only_when_the_link_is_used(outbox):
    assert web.get("/api/v1/auth/options").json()["verify_email"] is True
    assert _ask(" Newcomer@Example.com ").status_code == 202
    (message,) = _sent(outbox)
    assert message["to"] == [EMAIL]
    assert api.store.get_user_by_email(EMAIL) is None

    session = _confirm(_link_token(message)).json()["access_token"]
    created = web.post("/api/v1/accounts", json={"starting_balance": "1", "as_of": "2025-01-01"}, headers={"Authorization": f"Bearer {session}"})
    assert created.status_code == 200
    assert _login().status_code == 200


def test_links_cannot_change_an_existing_account(outbox):
    _ask()
    _ask()
    first, second = [_link_token(message) for message in _sent(outbox)]
    assert _confirm(first).status_code == 200
    for token in (first, second):
        assert _confirm(token, "a different password").status_code == 400
    assert _login().status_code == 200


def test_a_registered_address_gets_the_same_answer_and_a_different_email(outbox):
    unknown = _ask()
    _confirm(_link_token(_sent(outbox)[0]))
    known = _ask()
    assert (known.status_code, known.json()) == (unknown.status_code, unknown.json())
    message = _sent(outbox)[1]
    assert "already have" in message["subject"] and "#signup=" not in message["text"]


def test_wrong_kinds_of_token_are_rejected(outbox, monkeypatch):
    _ask()
    sign_up = _link_token(_sent(outbox)[0])
    session = _confirm(sign_up).json()["access_token"]
    web.post("/api/v1/auth/password-reset", json={"email": EMAIL})
    reset = _link_token(_sent(outbox)[1], "reset")
    monkeypatch.setattr(auth, "EMAIL_LINK_LIFETIME", timedelta(seconds=-1))
    expired = auth.create_sign_up_token("late@example.com", api.settings.auth_secret)

    for token in (session, reset, expired, "", "not-a-token"):
        assert _confirm(token).status_code == 400
    assert web.post("/api/v1/auth/password-reset/confirm", json={"token": sign_up, "password": PASSWORD}).status_code == 400
    assert web.delete("/api/v1/users/me", headers={"Authorization": f"Bearer {sign_up}"}).status_code == 401


def test_the_unverified_way_to_register_is_closed():
    response = web.post("/api/v1/auth/register", json={"email": EMAIL, "password": PASSWORD})
    assert response.status_code == 403
    assert api.store.get_user_by_email(EMAIL) is None


def test_emails_are_limited_per_address(outbox):
    assert {_ask().status_code for _ in range(5)} == {202}
    assert len(_sent(outbox)) == api.EMAILS_PER_ADDRESS


def test_sign_up_links_are_off_by_default(monkeypatch):
    monkeypatch.setattr(api, "settings", replace(api.settings, verify_email=False))
    assert web.get("/api/v1/auth/options").json() == {"verify_email": False, "invite_only": False, "sample_data": True}
    assert _ask().status_code == 404
    assert web.post("/api/v1/auth/register", json={"email": EMAIL, "password": PASSWORD}).status_code == 200


def test_sign_in_does_the_same_work_for_an_unknown_address(monkeypatch):
    calls = []
    monkeypatch.setattr(auth.bcrypt, "checkpw", lambda *_: calls.append(1) or True)
    assert _login().status_code == 401
    assert calls == [1]


@pytest.mark.parametrize("text", [
    "Click here <victim@example.com>",
    "victim@example.com, other@example.com",
    "victim@example.com;other@example.com",
    "victim@example.com\nBcc: other@example.com",
    '"victim"@example.com',
    "victim@localhost",
    "victim@example.com\u200b",
])
def test_only_a_plain_address_gets_email(outbox, text):
    for path in ("sign-up", "password-reset"):
        response = web.post(f"/api/v1/auth/{path}", json={"email": text})
        assert response.status_code == 422
        assert response.json()["detail"][0]["msg"] == "Enter a valid email address"
    assert _sent(outbox) == []
