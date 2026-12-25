import hashlib
import logging
import os
import re
import secrets
import socket
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from threading import Event
from time import perf_counter, sleep
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import pytest
from fastapi.testclient import TestClient

import backend.api as api
from backend.auth import create_access_token
from backend.core.models import Account
from backend.storage import ScenarioStore


web = TestClient(api.app)
SITE = {"Origin": "http://localhost:5173"}
PRIVATE = "Private-7731"
SERVER_VALUES = re.compile(r"auth secret fingerprint=[0-9a-f]{8}|request_id=[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|duration_ms=\d+\.\d{2}|server process \[\d+\]|127\.0\.0\.1:\d+")


def _leaks(text):
    """True if the marker appears outside the values the server makes up itself: a random request id can hold "7731" too."""
    return "7731" in SERVER_VALUES.sub("", text)


def test_the_leak_check_ignores_only_what_the_server_makes_up():
    made_up = "request_id=05e55744-867d-455a-8fe0-977731608b00"
    assert not _leaks(f"request method=GET path=unknown status=200 duration_ms=0.77 {made_up}")
    assert not _leaks("duration_ms=7731.00")
    assert not _leaks("Started server process [17731] Uvicorn running on http://127.0.0.1:37731")
    for leak in (f"{made_up} 7731.00", f"{made_up}7731", f"balance=7731 {made_up}", "request_id=7731", "duration_ms=7731", "path=/accounts/7731", PRIVATE):
        assert _leaks(leak), leak


@pytest.fixture
def plan(tmp_path, monkeypatch):
    monkeypatch.setattr(api, "store", ScenarioStore(str(tmp_path / "security.sqlite")))
    user_id, key = api.store.create_user("private-7731@example.com", "unused")
    headers = {**SITE, "Authorization": f"Bearer {create_access_token(user_id, api.settings.auth_secret, key)}"}
    account_id = web.post("/api/v1/accounts", headers=headers, json={"starting_balance": "7731.00", "as_of": "2025-06-13"}).json()["id"]
    return f"/api/v1/accounts/{account_id}", headers


def _break(*_, **__):
    raise RuntimeError(f"{PRIVATE} private-7731@example.com")


def _answers(plan, monkeypatch):
    path, headers = plan
    yield 200, web.get(path, headers=headers)
    yield 200, web.get(f"{path}/projection", headers=headers)
    yield 200, web.get("/health", headers=SITE)
    yield 401, web.get(path, headers=SITE)
    yield 404, web.get("/nothing", headers=SITE)
    yield 405, web.delete("/health", headers=SITE)
    yield 422, web.post("/api/v1/auth/login", headers=SITE, json={})
    yield 413, web.post("/api/v1/auth/login", headers=SITE, content=b" " * (api.MAX_BODY_BYTES + 1))
    yield 200, web.options(path, headers={**SITE, "Access-Control-Request-Method": "PUT"})
    with monkeypatch.context() as broken:
        broken.setattr(api.store, "get_account", _break)
        yield 500, web.get(path, headers=headers)
    with monkeypatch.context() as limited:
        limited.setattr(api, "CALCULATIONS_PER_MINUTE", 0)
        yield 429, web.get(f"{path}/projection", headers=headers)
    yield 204, web.delete("/api/v1/users/me", headers=headers)


def test_every_answer_has_the_security_headers_and_reaches_the_website(plan, monkeypatch):
    for status, answer in _answers(plan, monkeypatch):
        assert answer.status_code == status
        assert answer.headers["cache-control"] == "no-store"
        assert answer.headers["x-content-type-options"] == "nosniff"
        assert answer.headers["x-frame-options"] == "DENY"
        assert answer.headers["referrer-policy"] == "no-referrer"
        assert answer.headers["strict-transport-security"].startswith("max-age=")
        assert answer.headers["content-security-policy"] == "default-src 'none'; frame-ancestors 'none'"
        assert answer.headers["access-control-allow-origin"] == SITE["Origin"]
        assert len(answer.headers["x-request-id"]) == 36


def test_other_websites_are_still_refused():
    assert "access-control-allow-origin" not in web.get("/health", headers={"Origin": "https://other.example.com"}).headers


def test_every_request_gets_one_log_line_without_personal_details(plan, monkeypatch, caplog):
    templates = [
        "/api/v1/accounts/{account_id}", "/api/v1/accounts/{account_id}/projection", "/health", "/api/v1/accounts/{account_id}",
        "unknown", "/health", "/api/v1/auth/login", "/api/v1/auth/login", "/api/v1/accounts/{account_id}",
        "/api/v1/accounts/{account_id}", "/api/v1/accounts/{account_id}/projection", "/api/v1/users/me",
    ]
    for template, (status, answer) in zip(templates, _answers(plan, monkeypatch), strict=True):
        lines = [record for record in caplog.records if record.getMessage().startswith("request ")]
        if (template, status) == ("/health", 200):
            assert not lines  # Render asks every few seconds.
            continue
        assert len(lines) == 1 and lines[0].levelno == logging.INFO
        pattern = rf"request method=[A-Z]+ path={re.escape(template)} status={status} duration_ms=[\d.]+ request_id={answer.headers['x-request-id']}"
        assert re.fullmatch(pattern, lines[0].getMessage())
        assert not _leaks(caplog.text)
        caplog.clear()


def test_nothing_a_visitor_types_reaches_the_log(caplog):
    web.get(f"/{PRIVATE}?q={PRIVATE}", headers={"User-Agent": PRIVATE})
    web.get(f"/api/v1/accounts/{PRIVATE}?q={PRIVATE}")
    web.request(PRIVATE.upper(), "/health")
    for request_id in ("private-7731@example.com", "status=200 7731", "7731" * 10):
        answer = web.get("/api/v1/auth/options", headers={"X-Request-ID": request_id})
        assert len(answer.headers["x-request-id"]) == 36 and answer.headers["x-request-id"] != request_id
    assert len(caplog.records) >= 6
    assert not _leaks(caplog.text)


def test_an_unexpected_error_is_logged_by_kind_and_place_only(plan, monkeypatch, caplog):
    monkeypatch.setattr(api.store, "get_account", _break)
    answer = web.get(plan[0], headers=plan[1])
    assert (answer.status_code, answer.json()) == (500, {"detail": "Something went wrong. Try again in a moment."})
    (error,) = [record.getMessage() for record in caplog.records if record.levelno == logging.ERROR]
    assert re.fullmatch(rf"unhandled error: RuntimeError at .*api\.py:\d+.* request_id={answer.headers['x-request-id']}", error)
    assert not _leaks(caplog.text)


def test_a_failed_cleanup_is_logged_without_its_message(monkeypatch, caplog):
    class Stop(BaseException):
        pass

    def stop(_):
        raise Stop

    monkeypatch.setattr(api, "_delete_old_data", _break)
    monkeypatch.setattr(api.asyncio, "sleep", stop)
    with pytest.raises(Stop):
        api.asyncio.run(api._delete_old_data_hourly())
    assert "data cleanup failed: RuntimeError at" in caplog.text and not _leaks(caplog.text)


def _limit_warnings(caplog):
    return [record.getMessage() for record in caplog.records if record.levelno == logging.WARNING and record.getMessage().startswith("service limit reached: ")]


def test_shared_limits_warn_in_words_an_alert_can_match(plan, tmp_path, monkeypatch, caplog):
    monkeypatch.setattr(api, "settings", api.Settings(email_outbox=str(tmp_path / "outbox.jsonl"), verify_email=True))
    for name in ("EMAILS_PER_DAY", "SIGN_UP_EMAILS_PER_DAY"):
        with monkeypatch.context() as full:
            api.email_limiter.clear()
            full.setattr(api, name, 1)
            for number in range(2):
                api._send_sign_up(f"new{number}@example.com")
            assert _limit_warnings(caplog) == ["service limit reached: sign-up email not sent: daily limit for the whole service"]
            caplog.clear()

    monkeypatch.setattr(api, "MAX_DEMO_USERS", 1)
    today = {"as_of": datetime.now(timezone.utc).date().isoformat()}
    for expected in ([], ["service limit reached: the oldest sample plan was deleted early"]):
        assert web.post("/api/v1/auth/demo", json=today).status_code == 200
        assert _limit_warnings(caplog) == expected

    for name, value, expected in (("MAX_WAITING", 1, "calculation queue is full"), ("MAX_SECONDS", 0.01, "calculation waited too long")):
        caplog.clear()
        with monkeypatch.context() as small, api.calculations.turn("someone else"):
            small.setattr(api.calculations, name, value)
            assert web.get(f"{plan[0]}/projection", headers=plan[1]).status_code == 503
        assert _limit_warnings(caplog) == [f"service limit reached: {expected}"]


def test_calculations_are_shared_between_networks(plan, monkeypatch):
    monkeypatch.setattr(api, "settings", api.Settings(client_ip_header="X-Client-IP"))
    queue = api.calculations
    release = Event()

    def calculate(network):
        with queue.turn(network):
            release.wait(10)

    with ThreadPoolExecutor(2 * queue.MAX_WAITING_PER_NETWORK + 1) as pool:
        for network in ("203.0.113.1", "203.0.113.2"):
            for _ in range(queue.MAX_WAITING_PER_NETWORK):
                pool.submit(calculate, network)
            while queue._waiting[network] < queue.MAX_WAITING_PER_NETWORK:
                sleep(0.001)
            with pytest.raises(api.HTTPException), queue.turn(network):
                pass
        third = pool.submit(web.get, f"{plan[0]}/projection", headers={**plan[1], "X-Client-IP": "203.0.113.3"})
        sleep(0.2)
        assert not third.done()  # It has a place and is waiting for its turn.
        release.set()
        assert third.result().status_code == 200


def test_a_plan_can_open_on_the_web_and_a_phone_at_once(plan):
    """Four requests from one network. Both apps try up to three more times, waiting as long as this does."""
    path, headers = plan
    for number in range(20):
        web.post(f"{path}/bills", headers=headers, json={"name": f"Bill {number}", "amount": "500", "recurrence": {"kind": "WEEKLY", "anchor": "2025-06-16"}, "flexibility": "FLEXIBLE"})

    def load(kind):
        for retry in range(1, 5):
            answer = web.get(f"{path}/{kind}", headers=headers)
            if answer.status_code != 503:
                break
            sleep(retry * 0.5)
        return answer.status_code

    with ThreadPoolExecutor(4) as pool:
        assert list(pool.map(load, ["projection", "optimization"] * 2)) == [200] * 4


def test_one_home_is_one_network_for_calculations(plan, monkeypatch):
    monkeypatch.setattr(api, "settings", api.Settings(client_ip_header="X-Client-IP"))

    def ask(number):
        return web.get(f"{plan[0]}/projection", headers={**plan[1], "X-Client-IP": f"2001:db8:0:{number}::1"}).status_code

    with monkeypatch.context() as full:
        full.setattr(api.calculations, "MAX_WAITING_PER_NETWORK", 1)
        full.setattr(api.calculations, "MAX_SECONDS", 0.01)
        with api.calculations.turn("2001:db8::/56"):
            started = perf_counter()
            full.setattr(api.calculations, "MAX_SECONDS", 5)
            assert [ask(1), ask(2)] == [503, 503] and perf_counter() - started < 4  # Refused at once, not after waiting.
    api.auth_rate_limiter.clear()
    monkeypatch.setattr(api, "CALCULATIONS_PER_MINUTE", 2)
    assert [ask(number) for number in (1, 2, 3, 100)] == [200, 200, 429, 200]


def _run(tmp_path, code, **environment):
    root = Path(api.__file__).parents[1]
    settings = {"DATABASE_URL": f"sqlite:///{(tmp_path / 'started.sqlite').as_posix()}", **environment}
    return subprocess.run([sys.executable, "-c", code], cwd=root, env={**os.environ, **settings}, capture_output=True, text=True, timeout=60, check=True)


@pytest.mark.parametrize(("environment", "status"), [("production", 404), ("prod", 404), ("staging", 404), ("aws-demo", 404), ("development", 200)])
def test_the_api_description_is_shown_only_in_development(tmp_path, environment, status):
    code = (
        "from fastapi.testclient import TestClient; import backend.api as api; web = TestClient(api.app);"
        "answers = [web.get(path) for path in ('/docs', '/redoc', '/openapi.json')];"
        "print([answer.status_code for answer in answers], 'content-security-policy' in answers[0].headers, web.get('/health').status_code)"
    )
    started = _run(
        tmp_path, code, ENVIRONMENT=environment, AUTH_SECRET=os.urandom(16).hex(), CLIENT_IP_HEADER="CF-Connecting-IP", VERIFY_EMAIL="true",
        **({} if environment == "development" else {"RESEND_API_KEY": "synthetic", "EMAIL_FROM": "a@example.com", "WEB_URL": "https://app.example.com"}),
        **({"EMAIL_OUTBOX": str(tmp_path / "outbox.jsonl")} if environment == "development" else {}),
    )
    assert started.stdout.splitlines()[-1] == f"{[status] * 3} {status == 404} 200"


def test_the_real_server_logs_each_request_once(tmp_path):
    """The container sets no logging up, and Python then hides everything below a warning. Started with the container's own options, except for the address."""
    root = Path(api.__file__).parents[1]
    options = re.search(r"uvicorn (.+?)\"", (root / "Dockerfile").read_text(encoding="utf-8")).group(1)
    with socket.socket() as free:
        free.bind(("127.0.0.1", 0))
        port = free.getsockname()[1]
    options = options.replace("0.0.0.0", "127.0.0.1").replace("8000", str(port)).split()
    secret = secrets.token_hex(24)
    environment = {**os.environ, "DATABASE_URL": f"sqlite:///{(tmp_path / 'server.sqlite').as_posix()}", "AUTH_SECRET": secret}
    server = subprocess.Popen([sys.executable, "-m", "uvicorn", *options], cwd=root, env=environment, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

    def ask(path, **headers):
        try:
            with urlopen(Request(f"http://127.0.0.1:{port}{path}", headers=headers), timeout=5) as answer:
                return answer.status
        except HTTPError as error:
            return error.code

    try:
        for _ in range(100):
            try:
                assert ask("/health") == 200
                break
            except URLError:
                sleep(0.1)
        assert ask(f"/api/v1/accounts/7731?q={PRIVATE}", **{"X-Request-ID": "made-up-1"}) == 401
        assert ask(f"/{PRIVATE}", **{"X-Request-ID": "7731_not.accepted"}) == 404
        assert ask("/health") == 200
        with socket.create_connection(("127.0.0.1", port), timeout=5) as visitor:  # Asks for a WebSocket.
            visitor_port = visitor.getsockname()[1]
            visitor.sendall(f"GET /{PRIVATE}?q={PRIVATE} HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: {'A' * 22}==\r\n\r\n".encode())
            assert visitor.recv(1000)
    finally:
        server.terminate()
        output, errors = server.communicate(timeout=10)
    assert not _leaks(output + errors) and "GET" not in errors and f":{visitor_port}" not in errors
    assert secret not in output + errors
    fingerprint, *lines = output.splitlines()
    assert fingerprint == f"INFO cashflow.api auth secret fingerprint={hashlib.sha256(secret.encode()).hexdigest()[:8]}"
    assert len(lines) == 3
    assert re.fullmatch(r"INFO cashflow\.api request method=GET path=/api/v1/accounts/{account_id} status=401 duration_ms=[\d.]+ request_id=made-up-1", lines[0])
    assert re.fullmatch(r"INFO cashflow\.api request method=GET path=unknown status=404 duration_ms=[\d.]+ request_id=[0-9a-f-]{36}", lines[1])
    assert re.fullmatch(r"INFO cashflow\.api request method=GET path=unknown status=404 duration_ms=[\d.]+ request_id=[0-9a-f-]{36}", lines[2])


def test_every_deletion_is_logged_by_number_only(plan, tmp_path, caplog):
    store, now = api.store, datetime.now(timezone.utc)
    owner = store.get_user_by_email("private-7731@example.com")["id"]
    assert web.delete("/api/v1/users/me", headers=plan[1]).status_code == 204
    sample, _, _ = store.create_sample_user("sample@demo.invalid", now - timedelta(days=1), Account(Decimal(1), now.date()), [], [])
    store.delete_expired_users(now, 500)
    inactive, _ = store.create_user("private-7731@example.com", "unused")
    store.delete_inactive_users(now + timedelta(days=1))
    store.delete_user(inactive)  # Already gone, so there is nothing to report.
    lines = [record.getMessage() for record in caplog.records if record.name == "cashflow.storage"]
    assert lines == [f"deleted user {number}" for number in (owner, sample, inactive)]
    assert not _leaks(caplog.text) and "demo.invalid" not in caplog.text


def test_limits_for_one_person_or_network_warn_without_saying_who(plan, tmp_path, monkeypatch, caplog):
    path, headers = plan
    api.store.reset_password(1, api.store.session_key(1), api.hash_password("synthetic password"))
    headers["Authorization"] = f"Bearer {create_access_token(1, api.settings.auth_secret, api.store.session_key(1))}"
    monkeypatch.setattr(api, "settings", api.Settings(email_outbox=str(tmp_path / "outbox.jsonl"), auth_rate_limit_max_attempts=3, client_ip_header="X-Client-IP"))

    def warnings():
        found = [record.getMessage() for record in caplog.records if record.levelno == logging.WARNING]
        caplog.clear()
        return found

    def sign_in(network):
        return web.post("/api/v1/auth/login", headers={"X-Client-IP": network}, json={"email": "private-7731@example.com", "password": f"{PRIVATE} wrong"}).status_code

    assert [sign_in("203.0.113.1") for _ in range(4)] == [401, 401, 401, 429]
    assert warnings() == ["limit reached: login from one network"]
    monkeypatch.setattr(api, "SIGN_INS_PER_ADDRESS_PER_HOUR", 3)
    assert sign_in("203.0.113.2") == 429
    assert warnings() == ["limit reached: sign-ins for one address"]
    for _ in range(3):
        api._send_password_reset("private-7731@example.com")
    assert warnings() == ["limit reached: reset email not sent: limit for one address"]
    for name, kind, expected in (("CALCULATIONS_PER_MINUTE", "projection", "calculations from one network"), ("OPTIMIZATIONS_PER_MINUTE", "optimization", "suggestions for one person")):
        with monkeypatch.context() as small:
            small.setattr(api, name, 1)
            assert [web.get(f"{path}/{kind}", headers=headers).status_code for _ in range(2)] == [200, 429]
        assert warnings() == [f"limit reached: {expected}"]
        api.auth_rate_limiter.clear()
    monkeypatch.setattr(api.calculations, "MAX_WAITING_PER_NETWORK", 0)
    assert web.get(f"{path}/projection", headers=headers).status_code == 503
    assert warnings() == ["limit reached: waiting calculations from one network"]
