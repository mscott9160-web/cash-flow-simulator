import asyncio
import hmac
from collections import Counter
from contextlib import asynccontextmanager, contextmanager
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from enum import Enum
import logging
import os
import re
import sys
import traceback
from threading import Lock
from time import perf_counter
from typing import Annotated, Callable
from urllib.error import HTTPError
from uuid import uuid4

from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Path, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import AfterValidator, BaseModel, Field, TypeAdapter
from pydantic_core import PydanticCustomError
from starlette.datastructures import Headers, MutableHeaders
from starlette.routing import Match

from .core.models import Account, Bill, Flexibility, IncomeSource, RecurrenceRule, RecurrenceType
from .core.optimizer import OptimizationResult, optimize_schedule
from .core.projection import MAX_SHIFT, index_overrides, posted_date, project
from .core.recurrence import expand_recurrence
from .core.scheduling import can_move_to
from .auth import EMAIL_LINK_HOURS, TokenClaims, access_claims, auth_rate_limiter, client_key, create_access_token, create_reset_token, create_sign_up_token, email_limiter, enforce_auth_rate_limit, familiar_networks, hash_password, home_network, is_common_password, read_reset_token, read_sign_up_token, secret_fingerprint, sign_in_limiter, verify_password, warn_limit
from .demo import DEMO_LIFETIME, MAX_DEMO_USERS, sample_plan
from .mailer import send_email
from . import spreadsheet
from .storage import ItemRecord, ScenarioStore
from .settings import Settings, plain_address


# Limits that keep one person's requests from slowing the API for everyone.
MAX_BODY_BYTES = 64 * 1024
MAX_HORIZON_DAYS = 90
MAX_ACCOUNTS = 20
MAX_ITEMS = 100
MAX_OVERRIDES = 500
OPTIMIZATIONS_PER_MINUTE = 30  # For each person.
CALCULATIONS_PER_MINUTE = 240  # For each network, because one visitor can open several sample plans.

PlanDate = Annotated[date, Field(ge=date(1900, 1, 1), le=date(2100, 12, 31))]
# Cents, up to about a trillion dollars. Unlimited digits would fill the database and slow every calculation.
Money = Annotated[Decimal, Field(max_digits=14, decimal_places=2)]
Amount = Annotated[Money, Field(gt=0)]
Percent = Annotated[Decimal, Field(ge=0, le=100, max_digits=5, decimal_places=2)]
MAX_ID = 2**31 - 1
Id = Annotated[int, Path(ge=1, le=MAX_ID)]
# PostgreSQL cannot store the NUL character.
Name = Annotated[str, Field(min_length=1, max_length=120, pattern=r"^[^\x00]*$")]


class RecurrenceRequest(BaseModel):
    kind: RecurrenceType
    anchor: PlanDate
    day_of_month: int | None = Field(default=None, ge=1, le=31)
    second_day_of_month: int | None = Field(default=None, ge=1, le=31)


class AccountRequest(BaseModel):
    starting_balance: Money
    as_of: PlanDate
    # Older apps do not send this. Their balances are from before that day's bills and income.
    day_complete: bool = False


class CushionRequest(BaseModel):
    cushion: Annotated[Money, Field(ge=0)]


# bcrypt rejects the NUL character.
Password = Annotated[str, Field(min_length=8, max_length=72, pattern=r"^[^\x00]*$")]


def _uncommon(password: str) -> str:
    if is_common_password(password):
        raise PydanticCustomError("common_password", "This password is too common and easy to guess. Choose a different one")
    return password


# Only for setting a password, so people who already have a common one can still sign in.
NewPassword = Annotated[Password, AfterValidator(_uncommon)]


class AuthRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320, pattern=r"^[^\x00]*$")
    password: Password


class RegisterRequest(AuthRequest):
    password: NewPassword


def _plain_address(value: str) -> str:
    email = plain_address(value)
    if email is None:
        raise PydanticCustomError("email", "Enter a valid email address")
    return email


class EmailRequest(BaseModel):
    email: Annotated[str, AfterValidator(_plain_address)]


class EmailLinkConfirmation(BaseModel):
    token: str = Field(max_length=1000)
    password: NewPassword


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    account_id: int | None = None


class DemoRequest(BaseModel):
    as_of: date


class IncomeRequest(BaseModel):
    name: Name
    amount: Amount
    recurrence: RecurrenceRequest
    variance_pct: Percent = Decimal("0")
    enabled: bool = True


class BillRequest(BaseModel):
    name: Name
    amount: Amount
    recurrence: RecurrenceRequest
    flexibility: Flexibility
    variance_pct: Percent = Decimal("0")
    window_start: int | None = Field(default=None, ge=1, le=31)
    window_end: int | None = Field(default=None, ge=1, le=31)
    enabled: bool = True


class EnabledRequest(BaseModel):
    enabled: bool


class OverrideRequest(BaseModel):
    item_id: int | None = Field(default=None, gt=0, le=MAX_ID)
    bill_id: int | None = Field(default=None, gt=0, le=MAX_ID)
    occurrence_date: PlanDate
    new_date: PlanDate


class PaidEarlyRequest(BaseModel):
    due_date: PlanDate  # The payment's own date, as source_date in the projection.
    paid_date: PlanDate
    # Paid on the balance date, and the balance already includes it, so it is not taken off again. Kept only for that day.
    in_balance: bool = False


class OverrideResponse(BaseModel):
    id: int
    item_id: int
    bill_name: str
    occurrence_date: date
    new_date: date
    created_at: str
    paid_early: bool = False  # True: the person paid it on new_date. False: a move, from a suggestion.
    # Paid on the balance date, which the balance already includes. Sent only when true, so older apps and exports keep the
    # shape they know. Needs exclude_if, which Pydantic 2.11 lacks; requirements.txt pins a later version.
    in_balance: bool = Field(default=False, exclude_if=lambda value: not value)


class RecurrenceResponse(BaseModel):
    kind: RecurrenceType
    anchor: date
    day_of_month: int | None
    second_day_of_month: int | None


class UserResponse(BaseModel):
    account_id: int | None


class AccountResponse(BaseModel):
    id: int
    starting_balance: str
    as_of: date
    cushion: str
    day_complete: bool


class AccountExportItemResponse(BaseModel):
    id: int
    item_id: int
    kind: str
    enabled: bool
    name: str
    amount: str
    variance_pct: str
    recurrence: RecurrenceResponse
    flexibility: str | None = None
    window_start: int | None = None
    window_end: int | None = None


class AccountExportResponse(BaseModel):
    email: str | None  # A sample plan has none.
    account: AccountResponse
    incomes: list[AccountExportItemResponse]
    bills: list[AccountExportItemResponse]
    overrides: list[OverrideResponse]


class EventResponse(BaseModel):
    name: str
    amount: Decimal
    source_date: date
    posted_date: date
    kind: str
    paid_early: bool = False  # A bill the person paid before source_date, its due date.
    item_id: int | None = None  # The saved bill, so two bills with the same name can be told apart. None for income.


class ProjectedDayResponse(BaseModel):
    date: date
    opening_balance: Decimal
    events: list[EventResponse]
    closing_balance: Decimal


class BillMoveResponse(BaseModel):
    item_id: int
    bill_name: str
    original_date: date
    new_date: date
    after_min_balance: Decimal
    after_negative_days: int


class OptimizationResponse(BaseModel):
    moves: list[BillMoveResponse]
    before_min_balance: Decimal
    after_min_balance: Decimal
    before_negative_days: int
    after_negative_days: int
    recommendation: str


settings = Settings.from_environment()
logger = logging.getLogger("cashflow.api")
# For every "cashflow" logger. Without this, Python shows only warnings.
_log_output = logging.StreamHandler(sys.stdout)
_log_output.setFormatter(logging.Formatter("%(levelname)s %(name)s %(message)s"))
logging.getLogger("cashflow").setLevel(logging.INFO)
logging.getLogger("cashflow").addHandler(_log_output)
_demo_lock = Lock()


def _warn_service_limit(what: str) -> None:
    """For limits that everyone shares. Alerts match the words "service limit reached", so keep them."""
    logger.warning("service limit reached: %s", what)


def _describe(error: Exception) -> str:
    """The kind of error and the lines of ours it came through, without its message."""
    ours = [frame for frame in traceback.extract_tb(error.__traceback__) if frame.filename.startswith(os.path.dirname(__file__))]
    return f"{type(error).__name__} at {' > '.join(f'{os.path.basename(frame.filename)}:{frame.lineno}' for frame in ours)}"


# Published in docs/DATA-RETENTION.md. Change both together.
INACTIVE_USER_RETENTION = timedelta(days=365)


def _delete_old_data() -> None:
    now = datetime.now(timezone.utc)
    store.delete_expired_users(now, MAX_DEMO_USERS)
    inactive = store.delete_inactive_users(now - INACTIVE_USER_RETENTION)
    if inactive:
        logger.warning("deleted %s inactive users", inactive)


async def _delete_old_data_hourly() -> None:
    while True:
        try:
            await asyncio.to_thread(_delete_old_data)
        except Exception as error:
            logger.error("data cleanup failed: %s", _describe(error))
        await asyncio.sleep(3600)


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Only a short fingerprint, never the secret: it shows whether a new AUTH_SECRET is in use, for example after a restore.
    logger.info("auth secret fingerprint=%s", secret_fingerprint(settings.auth_secret))
    cleanup = asyncio.create_task(_delete_old_data_hourly())
    yield
    cleanup.cancel()


NO_DOCS = {"docs_url": None, "redoc_url": None, "openapi_url": None}
app = FastAPI(title="Cashflow Simulator API", version="0.1.0", lifespan=lifespan, **({} if settings.environment == "development" else NO_DOCS))


@app.exception_handler(RequestValidationError)
async def validation_error_response(_: Request, error: RequestValidationError) -> JSONResponse:
    """Leave out the rejected values: they can be passwords, and values that cannot be encoded would end up in a logged traceback."""
    return JSONResponse({"detail": [{key: item[key] for key in ("type", "loc", "msg")} for item in error.errors()]}, status_code=422)


class BodyLimit:
    """Refuses large requests before anything reads them into memory."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        body, more, connected = b"", True, True
        while more:
            message = await receive()
            if message["type"] == "http.disconnect":
                connected = False  # Let the app handle it as usual.
                break
            body += message.get("body", b"")
            more = message.get("more_body", False)
            if len(body) > MAX_BODY_BYTES:
                return await JSONResponse({"detail": "This request is too large"}, status_code=413, headers={"Connection": "close"})(scope, receive, send)
        unread = True

        async def replay():
            nonlocal unread
            if unread:
                unread = False
                return {"type": "http.request", "body": body, "more_body": not connected}
            return await receive()

        await self.app(scope, replay, send)


app.add_middleware(BodyLimit)


class SafeErrors:
    """Answers when something breaks. The log gets only the kind of error and where, because error messages can contain personal data."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        started = False

        async def note(message):
            nonlocal started
            started = True
            await send(message)

        try:
            await self.app(scope, receive, note)
        except Exception as error:
            logger.error("unhandled error: %s request_id=%s", _describe(error), scope.get("request_id"))
            if not started:
                await JSONResponse({"detail": "Something went wrong. Try again in a moment."}, status_code=500)(scope, receive, send)


app.add_middleware(SafeErrors)
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_origins),
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


DOCS_PATHS = {"/docs", "/docs/oauth2-redirect", "/redoc"} if settings.environment == "development" else set()
METHODS = {"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"}
RESPONSE_HEADERS = {
    "Cache-Control": "no-store",  # Almost every response is personal.
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Strict-Transport-Security": "max-age=31536000",  # Browsers ignore this on http://localhost.
}


class RequestLog:
    """Adds the headers above and a log line to every request. Added last, so it also covers requests refused by the others."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        supplied = Headers(scope=scope).get("x-request-id", "")
        # It ends up in the log, so accept only something that looks like an id.
        request_id = scope["request_id"] = supplied if re.fullmatch(r"[A-Za-z0-9-]{1,36}", supplied) else str(uuid4())
        started_at, finished_at, status = perf_counter(), None, 500

        async def note(message):
            nonlocal finished_at, status
            if message["type"] == "http.response.start":
                status = message["status"]
                headers = MutableHeaders(scope=message)
                headers.update({**RESPONSE_HEADERS, "X-Request-ID": request_id})
                if scope["path"] not in DOCS_PATHS:  # Those pages load scripts.
                    headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
            await send(message)
            if message["type"] == "http.response.body" and not message.get("more_body"):
                finished_at = perf_counter()  # Emails are sent after this.

        try:
            await self.app(scope, receive, note)
        finally:
            path = _route_template(scope)
            if (path, status) != ("/health", 200):  # Render asks every few seconds.
                method = scope["method"] if scope["method"] in METHODS else "OTHER"
                duration_ms = ((finished_at or perf_counter()) - started_at) * 1000
                logger.info("request method=%s path=%s status=%s duration_ms=%.2f request_id=%s", method, path, status, duration_ms, request_id)


def _route_template(scope) -> str:
    """Never the real path, which has ids and anything else a visitor typed."""
    route = scope.get("route") or next((route for route in app.routes if route.matches(scope)[0] != Match.NONE), None)
    return getattr(route, "path", "unknown")


app.add_middleware(RequestLog)
store = ScenarioStore(settings.database_url or settings.database_path)


def current_user_id(claims: TokenClaims = Depends(access_claims)) -> int:
    key = store.session_key(claims.user_id)
    # Sessions were ended, the password was reset, or the user was deleted. A later user with the same number has a different key.
    if not key or not hmac.compare_digest(key.encode(), claims.key.encode()):
        raise HTTPException(status_code=401, detail="Invalid authentication credentials", headers={"WWW-Authenticate": "Bearer"})
    return claims.user_id


def _recurrence(request: RecurrenceRequest, saved: RecurrenceRule | None = None) -> RecurrenceRule:
    """Installed apps cannot choose twice-a-month days. One edits without them, and another sends the saved ones back unchanged."""
    first, second = days = request.day_of_month, request.second_day_of_month
    rule = RecurrenceRule(request.kind, request.anchor, first, second)
    saved_days = (saved.day_of_month, saved.second_day_of_month) if saved else None
    was_twice = saved is not None and saved.kind == RecurrenceType.SEMI_MONTHLY
    if rule.kind != RecurrenceType.SEMI_MONTHLY:
        left_over = second is not None or (was_twice and days == saved_days)
        return RecurrenceRule(rule.kind, rule.anchor) if left_over else rule
    if days == (None, None):  # Nothing saved either means the 1st and 15th.
        return RecurrenceRule(rule.kind, rule.anchor, *saved_days) if was_twice else rule
    if days == saved_days:
        return rule
    if first is None or second is None:
        problem = "Enter both days of the month"
    elif first == second:
        problem = "Choose two different days of the month"
    elif min(first, second) >= 28:
        problem = "Choose at least one day before the 28th, because both would be the same date in February"
    else:
        return rule
    raise RequestValidationError([{"type": "days", "loc": ("body", "recurrence", "second_day_of_month"), "msg": problem}])


def _saved_recurrence(account_id: int, item_id: int, kind: str) -> RecurrenceRule | None:
    return next((record.item.recurrence for record in store.list_items(account_id, kind) if record.id == item_id), None)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/ready")
def ready() -> dict[str, str]:
    try:
        store.check_ready()
    except Exception as error:
        logger.error("database check failed: %s", type(error).__name__)
        raise HTTPException(status_code=503, detail="Database is unavailable")
    return {"status": "ready"}


@app.post("/api/v1/auth/register")
def register(request: RegisterRequest, http_request: Request) -> dict[str, str]:
    enforce_auth_rate_limit(http_request, "register", settings.auth_rate_limit_max_attempts, settings.auth_rate_limit_window_seconds, settings.client_ip_header)
    if settings.verify_email:
        raise HTTPException(status_code=403, detail="New accounts now start with an email link. Reload the page or update the app.")
    email = request.email.strip().lower()
    if store.get_user_by_email(email) is not None:
        raise HTTPException(status_code=409, detail="Email is already registered")
    user = store.create_user(email, hash_password(request.password))
    if user is None:  # Someone registered it since the check above.
        raise HTTPException(status_code=409, detail="Email is already registered")
    familiar_networks.add(user.user_id, client_key(http_request, settings.client_ip_header))
    return {"access_token": create_access_token(user.user_id, settings.auth_secret, user.session_key), "token_type": "bearer"}


@app.get("/api/v1/auth/options")
def auth_options() -> dict[str, bool]:
    """Tells the apps how a new account starts, and whether to offer the sample plan."""
    return {"verify_email": settings.verify_email, "invite_only": settings.invited_emails is not None, "sample_data": settings.sample_data}


@app.post("/api/v1/auth/sign-up", status_code=202)
def request_sign_up(request: EmailRequest, http_request: Request, background: BackgroundTasks) -> dict[str, str]:
    """Responds the same way, in the same time, whether or not the address has an account or an invitation."""
    enforce_auth_rate_limit(http_request, "register", settings.auth_rate_limit_max_attempts, settings.auth_rate_limit_window_seconds, settings.client_ip_header)
    if not settings.verify_email:
        raise HTTPException(status_code=404, detail="Not found")
    background.add_task(_without_details, _send_sign_up, request.email)
    return {"status": "accepted"}


@app.post("/api/v1/auth/sign-up/confirm")
def confirm_sign_up(request: EmailLinkConfirmation, http_request: Request) -> dict[str, str]:
    """Creates the account. Until now nothing about the address has been saved."""
    enforce_auth_rate_limit(http_request, "sign-up-confirm", settings.auth_rate_limit_max_attempts, settings.auth_rate_limit_window_seconds, settings.client_ip_header)
    email = read_sign_up_token(request.token, settings.auth_secret)
    user = store.create_user(email, hash_password(request.password)) if email and settings.can_sign_up(email) else None
    if user is None:
        raise HTTPException(status_code=400, detail="This link has expired or was already used. Sign in, or create your account again.")
    familiar_networks.add(user.user_id, client_key(http_request, settings.client_ip_header))
    return {"access_token": create_access_token(user.user_id, settings.auth_secret, user.session_key), "token_type": "bearer"}


# For each address, so guesses from many networks add up.
SIGN_INS_PER_ADDRESS_PER_HOUR = 50
SIGN_INS_PER_ADDRESS_PER_HOME = 40  # Also an hour, and lower, so one home connection cannot use up the limit above alone.


@app.post("/api/v1/auth/login", response_model_exclude_none=True)
def login(request: AuthRequest, http_request: Request) -> LoginResponse:
    enforce_auth_rate_limit(http_request, "login", settings.auth_rate_limit_max_attempts, settings.auth_rate_limit_window_seconds, settings.client_ip_header)
    email = request.email.strip().lower()
    network = client_key(http_request, settings.client_ip_header)
    limits = (
        (f"{email} {home_network(network)}", "home", SIGN_INS_PER_ADDRESS_PER_HOME, 3600),
        (email, "everywhere", SIGN_INS_PER_ADDRESS_PER_HOUR, 3600),
    )
    limited = not sign_in_limiter.allow_all(*limits)  # Counted before the check, so simultaneous guesses cannot slip past.
    user = store.get_user_by_email(email)
    correct = verify_password(request.password, user and user["password_hash"])
    if limited:
        warn_limit("sign-ins for one address")
    # Past the limit, the right password still works where its owner has signed in before. Every other attempt gets this answer,
    # after the same work, so it does not reveal whether the address has an account or the password was right.
    if limited and not (correct and familiar_networks.knows(int(user["id"]), network)):
        raise HTTPException(status_code=429, detail="Too many sign-in attempts for this email address. Wait an hour, or reset your password.", headers={"Retry-After": "3600"})
    if not correct or not store.record_sign_in(int(user["id"])):
        raise HTTPException(status_code=401, detail="Invalid email or password", headers={"WWW-Authenticate": "Bearer"})
    user_id = int(user["id"])
    familiar_networks.add(user_id, network)
    if not limited:
        sign_in_limiter.undo(*limits)  # Otherwise a stranger could tell that the owner had signed in.
    return LoginResponse(access_token=create_access_token(user_id, settings.auth_secret, user["session_key"]), account_id=store.latest_account_id(user_id))


# Of each kind, while its links last, so if a stranger uses this up, the owner still has a working link.
EMAILS_PER_ADDRESS = 2
EXTRA_CHANCES_PER_DAY = 3  # For each address, after a completed reset or a send that may have failed.
# Resend's free plan allows 100 emails a day and 3,000 a month.
EMAILS_PER_DAY = 90
SIGN_UP_EMAILS_PER_DAY = 60  # Anyone can ask for these for any address, so the rest are kept for password resets.
DAY = 24 * 3600


def _inbox(email: str) -> str:
    """Mail for name+anything@ usually reaches name@, so those share one limit, apart from name@ so they cannot hold it back.

    Only for email limits: these are still separate accounts.
    """
    name, domain = email.rsplit("@", 1)
    base, plus, _ = name.partition("+")
    return f"{base}{plus}@{domain}"


def _email_link(purpose: str, email: str, write: Callable[[str], tuple[str, str] | None]) -> None:
    if write(email) is None:
        return
    address_limit = (_inbox(email), purpose, EMAILS_PER_ADDRESS, EMAIL_LINK_HOURS * 3600)
    totals = [("everyone", "all", EMAILS_PER_DAY, DAY)]
    if purpose == "sign-up":
        totals.append(("everyone", "all sign-up", SIGN_UP_EMAILS_PER_DAY, DAY))
    if not email_limiter.allow_all(address_limit):
        warn_limit(f"{purpose} email not sent: limit for one address")
        return
    # An email that is not sent leaves no link, so it must not count toward the address.
    if not email_limiter.allow_all(*totals):
        email_limiter.undo(address_limit)
        _warn_service_limit(f"{purpose} email not sent: daily limit for the whole service")
        return
    # Written again now that it is counted. A link from before could have been cancelled by a password change in between.
    message = write(email)
    if message is None:
        email_limiter.undo(address_limit, *totals)
        return
    try:
        send_email(settings, email, *message)
    except Exception as error:
        if isinstance(error, HTTPError) and error.code < 500:  # The provider refused it.
            email_limiter.undo(address_limit, *totals)
        # Otherwise it may have been sent, so it stays in the totals, and only a few can be asked for again.
        elif _allow_extra(email, f"{purpose} unsure"):
            email_limiter.undo(address_limit)
        raise


def _allow_extra(email: str, reason: str) -> bool:
    """Without this, one address could use up the daily total by repeating whatever gives it more emails."""
    return email_limiter.allow(_inbox(email), reason, EXTRA_CHANCES_PER_DAY, DAY)


def _reset_message(email: str) -> tuple[str, str] | None:
    user = store.get_user_by_email(email)
    if user is None or user["expires_at"] is not None:  # Sample users have no inbox.
        return None
    token = create_reset_token(int(user["id"]), settings.auth_secret, user["session_key"])
    return (
        "Reset your Cashflow password",
        "Someone asked to reset the password for your Cashflow account.\n\n"
        f"To choose a new password, open this link within {EMAIL_LINK_HOURS} hours. It works once:\n{settings.web_url}/#reset={token}\n\n"
        "If you did not ask for this, ignore this email. Your password has not changed.\n",
    )


def _sign_up_message(email: str) -> tuple[str, str] | None:
    if store.get_user_by_email(email) is not None:
        return (
            "You already have a Cashflow account",
            "Someone tried to create a Cashflow account with this address, but you already have one.\n\n"
            f"Sign in at {settings.web_url}. If you forgot your password, you can reset it there.\n\n"
            "If this was not you, ignore this email. Nothing has changed.\n",
        )
    if not settings.can_sign_up(email):
        return None
    return (
        "Finish creating your Cashflow account",
        f"To confirm this address and choose a password, open this link within {EMAIL_LINK_HOURS} hours:\n"
        f"{settings.web_url}/#signup={create_sign_up_token(email, settings.auth_secret)}\n\n"
        "If you did not ask for this, ignore this email. No account has been created.\n",
    )


def _send_password_reset(email: str) -> None:
    _email_link("reset", email, _reset_message)


def _send_sign_up(email: str) -> None:
    _email_link("sign-up", email, _sign_up_message)


def _without_details(send: Callable[[str], None], email: str) -> None:
    try:
        send(email)
    except Exception as error:
        # Only the type: the details could include the address or the link.
        logger.error("account email failed: %s", type(error).__name__)


@app.post("/api/v1/auth/password-reset", status_code=202)
def request_password_reset(request: EmailRequest, http_request: Request, background: BackgroundTasks) -> dict[str, str]:
    """Responds the same way, in the same time, whether or not the address has an account."""
    enforce_auth_rate_limit(http_request, "reset", settings.auth_rate_limit_max_attempts, settings.auth_rate_limit_window_seconds, settings.client_ip_header)
    if not settings.can_send_email:
        raise HTTPException(status_code=503, detail="Password reset is not available yet")
    background.add_task(_without_details, _send_password_reset, request.email)
    return {"status": "accepted"}


@app.post("/api/v1/auth/password-reset/confirm", status_code=204)
def confirm_password_reset(request: EmailLinkConfirmation, http_request: Request) -> None:
    enforce_auth_rate_limit(http_request, "reset-confirm", settings.auth_rate_limit_max_attempts, settings.auth_rate_limit_window_seconds, settings.client_ip_header)
    claims = read_reset_token(request.token, settings.auth_secret)
    email = claims and store.reset_password(claims.user_id, claims.key, hash_password(request.password))
    if not email:
        raise HTTPException(status_code=400, detail="This reset link has expired or was already used. Ask for a new one.")
    if _allow_extra(email, "reset done"):
        email_limiter.forget(_inbox(email), "reset")  # The links already sent have stopped working.
    # The way back in while someone else is using up the sign-in limit. Earlier networks could be an intruder's.
    familiar_networks.forget(claims.user_id)
    familiar_networks.add(claims.user_id, client_key(http_request, settings.client_ip_header))


@app.post("/api/v1/auth/demo")
def start_demo(request: DemoRequest, http_request: Request) -> LoginResponse:
    """Give a visitor a private, temporary copy of the synthetic sample plan."""
    enforce_auth_rate_limit(http_request, "demo", settings.auth_rate_limit_max_attempts, settings.auth_rate_limit_window_seconds, settings.client_ip_header)
    if not settings.sample_data:
        raise HTTPException(status_code=404, detail="Sample data is not available here")
    now = datetime.now(timezone.utc)
    # The visitor's own date can differ from UTC by a day.
    if abs(request.as_of - now.date()) > timedelta(days=1):
        raise HTTPException(status_code=422, detail="as_of must be today's date")
    plan = sample_plan(request.as_of)
    # One at a time, so simultaneous visitors cannot exceed the limit. This relies on running a single API instance.
    with _demo_lock:
        store.delete_expired_users(now, MAX_DEMO_USERS)
        if store.delete_expired_users(now, MAX_DEMO_USERS - 1):
            _warn_service_limit("the oldest sample plan was deleted early")
        user_id, account_id, key = store.create_sample_user(f"{uuid4()}@demo.invalid", now + DEMO_LIFETIME, *plan)
    return LoginResponse(access_token=create_access_token(user_id, settings.auth_secret, key), account_id=account_id)


@app.post("/api/v1/accounts")
def create_account(request: AccountRequest, user_id: int = Depends(current_user_id)) -> dict[str, int]:
    if not store.user_exists(user_id):
        raise HTTPException(status_code=401, detail="Invalid authentication credentials", headers={"WWW-Authenticate": "Bearer"})
    if store.count_accounts(user_id) >= MAX_ACCOUNTS:
        raise HTTPException(status_code=409, detail=f"You can have up to {MAX_ACCOUNTS} plans")
    account_id = store.create_account(Account(request.starting_balance, request.as_of, day_complete=request.day_complete), user_id)
    return {"id": account_id}


@app.put("/api/v1/accounts/{account_id}")
def update_account(account_id: Id, request: AccountRequest, user_id: int = Depends(current_user_id)) -> dict[str, int]:
    """Starts the projection again from a new balance and date. The cushion, incomes, bills, and moved bills stay.

    A payment marked as already in the balance was about the old one, so it is counted again unless the new date or day leaves it out.
    """
    if not store.update_account(account_id, user_id, Account(request.starting_balance, request.as_of, day_complete=request.day_complete)):
        raise HTTPException(status_code=404, detail="Account not found")
    return {"id": account_id}


@app.put("/api/v1/accounts/{account_id}/cushion")
def set_cushion(account_id: Id, request: CushionRequest, user_id: int = Depends(current_user_id)) -> dict[str, int]:
    """Separate from the balance, so an older app that updates a balance cannot reset it."""
    if not store.set_cushion(account_id, user_id, abs(request.cushion)):  # abs() turns -0 into 0.
        raise HTTPException(status_code=404, detail="Account not found")
    return {"id": account_id}


@app.post("/api/v1/accounts/{account_id}/incomes")
def create_income(account_id: Id, request: IncomeRequest, user_id: int = Depends(current_user_id)) -> dict[str, int]:
    if store.get_account(account_id, user_id) is None:
        raise HTTPException(status_code=404, detail="Account not found")
    _check_item_limit(account_id)
    income = IncomeSource(request.name, request.amount, _recurrence(request.recurrence), request.variance_pct)
    return {"id": store.create_income(account_id, income, request.enabled)}


def _check_item_limit(account_id: int) -> None:
    if store.count_items(account_id) >= MAX_ITEMS:
        raise HTTPException(status_code=409, detail=f"A plan can have up to {MAX_ITEMS} incomes and bills. Delete one to add another.")


def _item_response(record: ItemRecord) -> dict:
    item = record.item
    response = {
        "id": record.id,
        "item_id": record.item_id,
        "kind": record.kind,
        "enabled": record.enabled,
        "name": item.name,
        "amount": str(item.amount),
        "variance_pct": str(item.variance_pct),
        "recurrence": {
            "kind": item.recurrence.kind.value,
            "anchor": item.recurrence.anchor,
            "day_of_month": item.recurrence.day_of_month,
            "second_day_of_month": item.recurrence.second_day_of_month,
        },
    }
    if isinstance(item, Bill):
        response.update({"flexibility": item.flexibility.value, "window_start": item.window_start, "window_end": item.window_end})
    return response


def _account_response(account_id: int, account: Account) -> dict:
    return {"id": account_id, "starting_balance": str(account.starting_balance), "as_of": account.as_of, "cushion": str(account.cushion), "day_complete": account.day_complete}


@app.get("/api/v1/accounts/{account_id}", response_model=AccountResponse)
def get_account(account_id: Id, user_id: int = Depends(current_user_id)) -> dict:
    account = store.get_account(account_id, user_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found")
    return _account_response(account_id, account)


@app.get("/api/v1/accounts/{account_id}/incomes")
def list_incomes(account_id: Id, user_id: int = Depends(current_user_id)) -> list[dict]:
    if store.get_account(account_id, user_id) is None:
        raise HTTPException(status_code=404, detail="Account not found")
    return [_item_response(record) for record in store.list_items(account_id, "income")]


@app.get("/api/v1/accounts/{account_id}/export", response_model=AccountExportResponse)
def export_account(account_id: Id, user_id: int = Depends(current_user_id)) -> dict:
    account = store.get_account(account_id, user_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found")
    return {
        "email": store.login_email(user_id),
        "account": _account_response(account_id, account),
        "incomes": [_item_response(record) for record in store.list_items(account_id, "income")],
        "bills": [_item_response(record) for record in store.list_items(account_id, "bill")],
        "overrides": store.list_overrides(account_id),
    }


def _delete_user(user_id: int) -> None:
    store.delete_user(user_id)
    familiar_networks.forget(user_id)


@app.delete("/api/v1/accounts/{account_id}", status_code=204)
def delete_account(account_id: Id, user_id: int = Depends(current_user_id)) -> None:
    if store.get_account(account_id, user_id) is None:
        raise HTTPException(status_code=404, detail="Account not found")
    _delete_user(user_id)


@app.get("/api/v1/users/me", response_model=UserResponse)
def get_current_user(user_id: int = Depends(current_user_id)) -> dict:
    """The plan that signing in would open, so an app can check for one before starting another."""
    return {"account_id": store.latest_account_id(user_id)}


@app.delete("/api/v1/users/me", status_code=204)
def delete_current_user(user_id: int = Depends(current_user_id)) -> None:
    _delete_user(user_id)


@app.post("/api/v1/users/me/sign-out-everywhere", status_code=204)
def sign_out_everywhere(user_id: int = Depends(current_user_id)) -> None:
    """End every sign-in for the user, this one included, on every device."""
    if not store.end_sessions(user_id):
        raise HTTPException(status_code=401, detail="Invalid authentication credentials", headers={"WWW-Authenticate": "Bearer"})
    familiar_networks.forget(user_id)


@app.put("/api/v1/accounts/{account_id}/incomes/{item_id}")
def update_income(account_id: Id, item_id: Id, request: IncomeRequest, user_id: int = Depends(current_user_id)) -> dict[str, int]:
    if store.get_account(account_id, user_id) is None:
        raise HTTPException(status_code=404, detail="Account not found")
    item = IncomeSource(request.name, request.amount, _recurrence(request.recurrence, _saved_recurrence(account_id, item_id, "income")), request.variance_pct)
    if not store.update_income(account_id, item_id, item, request.enabled):
        raise HTTPException(status_code=404, detail="Income not found")
    return {"id": item_id}


@app.delete("/api/v1/accounts/{account_id}/incomes/{item_id}", status_code=204)
def delete_income(account_id: Id, item_id: Id, user_id: int = Depends(current_user_id)) -> None:
    if store.get_account(account_id, user_id) is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if not store.delete_item(account_id, item_id, "income"):
        raise HTTPException(status_code=404, detail="Income not found")


@app.patch("/api/v1/accounts/{account_id}/incomes/{item_id}/enabled")
def set_income_enabled(account_id: Id, item_id: Id, request: EnabledRequest, user_id: int = Depends(current_user_id)) -> dict[str, int | bool]:
    if store.get_account(account_id, user_id) is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if not store.set_item_enabled(account_id, item_id, "income", request.enabled):
        raise HTTPException(status_code=404, detail="Income not found")
    return {"id": item_id, "enabled": request.enabled}


@app.post("/api/v1/accounts/{account_id}/bills")
def create_bill(account_id: Id, request: BillRequest, user_id: int = Depends(current_user_id)) -> dict[str, int]:
    if store.get_account(account_id, user_id) is None:
        raise HTTPException(status_code=404, detail="Account not found")
    _check_item_limit(account_id)
    bill = Bill(request.name, request.amount, _recurrence(request.recurrence), request.flexibility, request.variance_pct, request.window_start, request.window_end)
    return {"id": store.create_bill(account_id, bill, request.enabled)}


@app.get("/api/v1/accounts/{account_id}/bills")
def list_bills(account_id: Id, user_id: int = Depends(current_user_id)) -> list[dict]:
    if store.get_account(account_id, user_id) is None:
        raise HTTPException(status_code=404, detail="Account not found")
    return [_item_response(record) for record in store.list_items(account_id, "bill")]


@app.put("/api/v1/accounts/{account_id}/bills/{item_id}")
def update_bill(account_id: Id, item_id: Id, request: BillRequest, user_id: int = Depends(current_user_id)) -> dict[str, int]:
    if store.get_account(account_id, user_id) is None:
        raise HTTPException(status_code=404, detail="Account not found")
    saved = _saved_recurrence(account_id, item_id, "bill")
    item = Bill(request.name, request.amount, _recurrence(request.recurrence, saved), request.flexibility, request.variance_pct, request.window_start, request.window_end)
    if not store.update_bill(account_id, item_id, item, request.enabled):
        raise HTTPException(status_code=404, detail="Bill not found")
    if item.recurrence != saved:
        _remove_unmatched_marks(account_id, item_id, item.recurrence)
    _remove_moves_it_cannot_make(account_id, item_id, item)
    return {"id": item_id}


def _remove_unmatched_marks(account_id: int, item_id: int, recurrence: RecurrenceRule) -> None:
    """New dates can leave a paid-early mark on a payment that is no longer due, so it is removed.

    Moves from a suggestion stay as they were: one that no longer matches a payment does nothing.
    """
    for mark in store.list_overrides(account_id):
        due = mark["occurrence_date"]
        if mark["item_id"] == item_id and mark["paid_early"] and due not in expand_recurrence(recurrence, due, due):
            store.delete_override(account_id, mark["id"])


def _remove_moves_it_cannot_make(account_id: int, item_id: int, bill: Bill) -> None:
    """A bill changed to "cannot move", or to a window, loses its moves from a suggestion that it can no longer make.

    The projection already leaves them out. Removing them too keeps them from counting toward the limit on moves, from
    showing as an applied change or in the export, and from coming back if the bill is later changed to one that can move.
    Paid-early marks stay: they were paid. Moves saved before this rule were removed once, by the migration
    20270102_0010, which spells out the same rule.
    """
    for move in store.list_overrides(account_id):
        if move["item_id"] == item_id and not move["paid_early"] and not can_move_to(bill, move["occurrence_date"], move["new_date"]):
            store.delete_override(account_id, move["id"])


@app.delete("/api/v1/accounts/{account_id}/bills/{item_id}", status_code=204)
def delete_bill(account_id: Id, item_id: Id, user_id: int = Depends(current_user_id)) -> None:
    if store.get_account(account_id, user_id) is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if not store.delete_item(account_id, item_id, "bill"):
        raise HTTPException(status_code=404, detail="Bill not found")


@app.patch("/api/v1/accounts/{account_id}/bills/{item_id}/enabled")
def set_bill_enabled(account_id: Id, item_id: Id, request: EnabledRequest, user_id: int = Depends(current_user_id)) -> dict[str, int | bool]:
    if store.get_account(account_id, user_id) is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if not store.set_item_enabled(account_id, item_id, "bill", request.enabled):
        raise HTTPException(status_code=404, detail="Bill not found")
    return {"id": item_id, "enabled": request.enabled}


@app.post("/api/v1/accounts/{account_id}/overrides", response_model=dict[str, int])
def create_override(account_id: Id, request: OverrideRequest, user_id: int = Depends(current_user_id)) -> dict[str, int]:
    account = store.get_account(account_id, user_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found")
    item_id = request.item_id or request.bill_id
    if item_id is None:
        raise HTTPException(status_code=422, detail="item_id or bill_id is required")
    bill = next((record.item for record in store.list_items(account_id, "bill") if record.id == item_id), None)
    if bill and bill.flexibility == Flexibility.FIXED:
        raise HTTPException(status_code=422, detail="This bill is set to be paid only on its date, so it cannot move. Change that first to move it.")
    if bill and not can_move_to(bill, request.occurrence_date, request.new_date):
        raise HTTPException(status_code=422, detail="Pick a day between this bill's earliest and latest day in the same month.")
    saved = next((move for move in store.list_overrides(account_id) if move["item_id"] == item_id and move["occurrence_date"] == request.occurrence_date), None)
    replaces = saved is not None
    if saved and saved["paid_early"]:  # It was paid, so a suggestion cannot move it.
        raise HTTPException(status_code=409, detail="This payment is marked as paid early. Undo that first to move it.")
    if not replaces and store.count_overrides(account_id) >= MAX_OVERRIDES:
        raise HTTPException(status_code=409, detail=f"A plan can have up to {MAX_OVERRIDES} moved bills. Undo one to move another.")
    if abs(request.new_date - request.occurrence_date) > MAX_SHIFT:
        raise HTTPException(status_code=422, detail="A bill can move by up to 31 days")
    if not replaces:  # A saved move can always be replaced.
        if bill and posted_date(bill, request.occurrence_date, {}) < account.first_day:  # It would be counted again.
            raise HTTPException(status_code=422, detail="Your balance already includes this payment.")
    # The bill would leave the projection without having been paid. Moves saved before the day was complete were paid.
    if account.day_complete and request.new_date == account.as_of:
        raise HTTPException(status_code=422, detail="Your balance already includes everything paid on that day. Pick a later day.")
    # Moving the same bill again replaces its earlier move.
    override_id = store.create_override(account_id, item_id, request.occurrence_date, request.new_date)
    if override_id is None:
        raise HTTPException(status_code=404, detail="Bill not found")
    return {"id": override_id}


@app.post("/api/v1/accounts/{account_id}/bills/{item_id}/paid-early", response_model=OverrideResponse)
def mark_paid_early(account_id: Id, item_id: Id, request: PaidEarlyRequest, user_id: int = Depends(current_user_id)) -> dict:
    """The person paid one payment of a bill before it was due. Undo it with DELETE /overrides/{id}.

    Unlike a move, this is allowed when the balance already includes the payment or its day is complete: the projection then
    leaves it out, which is right, because it was paid. Marking the same payment again replaces its earlier mark or move.
    Paid on the balance date of a day that is not complete, it is counted on that day unless in_balance says the balance has it.
    """
    if store.get_account(account_id, user_id) is None:
        raise HTTPException(status_code=404, detail="Account not found")
    bill = next((record.item for record in store.list_items(account_id, "bill") if record.id == item_id), None)
    if bill is None:
        raise HTTPException(status_code=404, detail="Bill not found")
    if request.due_date not in expand_recurrence(bill.recurrence, request.due_date, request.due_date):
        raise HTTPException(status_code=422, detail="This bill has no payment due on that date.")
    # Up to the day the payment is counted, when that is later: after a weekend for a fixed bill, or where a suggestion moved it.
    moves = index_overrides(tuple(move for move in store.get_core_overrides(account_id) if not move.paid_early))
    if request.paid_date > max(request.due_date, posted_date(bill, request.due_date, moves)):
        raise HTTPException(status_code=422, detail="Pick a date on or before the day this payment is counted.")
    if request.due_date - request.paid_date > MAX_SHIFT:
        raise HTTPException(status_code=422, detail="You can mark a payment up to 31 days early.")
    replaces = any(move["item_id"] == item_id and move["occurrence_date"] == request.due_date for move in store.list_overrides(account_id))
    if not replaces and store.count_overrides(account_id) >= MAX_OVERRIDES:
        raise HTTPException(status_code=409, detail=f"A plan can have up to {MAX_OVERRIDES} moved or paid-early bills. Undo one to add another.")
    # Saved only if the paid date is still the balance date as the mark is written. On any other day it would mean nothing.
    override_id = store.create_override(account_id, item_id, request.due_date, request.paid_date, paid_early=True, in_balance=request.in_balance)
    if override_id is None:  # Deleted since the check above.
        raise HTTPException(status_code=404, detail="Bill not found")
    return next(move for move in store.list_overrides(account_id) if move["id"] == override_id)


@app.get("/api/v1/accounts/{account_id}/overrides", response_model=list[OverrideResponse])
def list_overrides(account_id: Id, user_id: int = Depends(current_user_id)) -> list[dict]:
    if store.get_account(account_id, user_id) is None:
        raise HTTPException(status_code=404, detail="Account not found")
    return store.list_overrides(account_id)


@app.delete("/api/v1/accounts/{account_id}/overrides/{override_id}", status_code=204)
def delete_override(account_id: Id, override_id: Id, user_id: int = Depends(current_user_id)) -> None:
    if store.get_account(account_id, user_id) is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if not store.delete_override(account_id, override_id):
        raise HTTPException(status_code=404, detail="Override not found")


class CalculationQueue:
    """Runs one calculation at a time, so a flood of them cannot take every thread from ordinary requests."""

    MAX_WAITING = 12
    MAX_WAITING_PER_NETWORK = 2  # One open plan. Both apps try again when a second one is refused.
    MAX_SECONDS = 15

    def __init__(self) -> None:
        self._turn = Lock()
        self._counts_lock = Lock()
        self._waiting: Counter[str] = Counter()

    @contextmanager
    def turn(self, network: str):
        busy = HTTPException(status_code=503, detail="The service is busy. Try again in a moment.", headers={"Retry-After": "5"})
        with self._counts_lock:
            if self._waiting[network] >= self.MAX_WAITING_PER_NETWORK:
                warn_limit("waiting calculations from one network")
                raise busy
            if self._waiting.total() >= self.MAX_WAITING:
                _warn_service_limit("calculation queue is full")
                raise busy
            self._waiting[network] += 1
        try:
            if not self._turn.acquire(timeout=self.MAX_SECONDS):
                _warn_service_limit("calculation waited too long")
                raise busy
            try:
                yield
            finally:
                self._turn.release()
        finally:
            with self._counts_lock:
                self._waiting[network] -= 1
                if not self._waiting[network]:
                    del self._waiting[network]


calculations = CalculationQueue()


def _limit_calculations(request: Request) -> str:
    network = home_network(client_key(request, settings.client_ip_header))
    if not auth_rate_limiter.allow(network, "calculation", CALCULATIONS_PER_MINUTE, 60):
        warn_limit("calculations from one network")
        raise HTTPException(status_code=429, detail="Too many requests. Wait a minute and try again.", headers={"Retry-After": "60"})
    return network


def _projection_response(account: Account, incomes: list[IncomeSource], bills: list[Bill], horizon_days: int, overrides=()) -> list[ProjectedDayResponse]:
    series = project(account, incomes, bills, horizon_days, overrides)
    return [
        ProjectedDayResponse(
            date=day.date,
            opening_balance=day.opening_balance,
            events=[EventResponse(name=event.name, amount=event.amount, source_date=event.source_date, posted_date=event.posted_date, kind=event.kind.value, paid_early=event.paid_early, item_id=event.item_id) for event in day.events],
            closing_balance=day.closing_balance,
        )
        for day in series
    ]


_projection_json = TypeAdapter(list[ProjectedDayResponse])
Horizon = Annotated[int, Query(ge=1, le=MAX_HORIZON_DAYS)]


@app.get("/api/v1/accounts/{account_id}/projection", response_model=list[ProjectedDayResponse])
def saved_projection(account_id: Id, http_request: Request, horizon_days: Horizon = MAX_HORIZON_DAYS, user_id: int = Depends(current_user_id)) -> Response:
    account = store.get_account(account_id, user_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found")
    with calculations.turn(_limit_calculations(http_request)):
        days = _projection_response(account, store.get_items(account_id, "income"), store.get_items(account_id, "bill"), horizon_days, store.get_core_overrides(account_id))
        # Written here rather than by FastAPI, which would do it outside the queue.
        return Response(_projection_json.dump_json(days), media_type="application/json")


@app.get("/api/v1/accounts/{account_id}/export.xlsx", response_class=Response, responses={200: {"content": {spreadsheet.MEDIA_TYPE: {}}}})
def export_account_spreadsheet(account_id: Id, http_request: Request, user_id: int = Depends(current_user_id)) -> Response:
    """The same plan as the export above, with the next 90 days, as a workbook. Its name has no personal details."""
    account = store.get_account(account_id, user_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found")
    email, overrides = store.login_email(user_id), store.list_overrides(account_id)
    incomes, bills = store.list_items(account_id, "income"), store.list_items(account_id, "bill")
    # The workbook comes from the same projection, so it waits its turn with the others.
    with calculations.turn(_limit_calculations(http_request)):
        # Only what is turned on, as store.get_items gives the projection endpoint.
        turned_on = {kind: [record.item for record in records if record.enabled] for kind, records in (("income", incomes), ("bill", bills))}
        days = project(account, turned_on["income"], turned_on["bill"], MAX_HORIZON_DAYS, store.get_core_overrides(account_id))
        content = spreadsheet.build_workbook(email, account, incomes, bills, overrides, days)
    name = spreadsheet.file_name(datetime.now(timezone.utc).date())
    return Response(content, media_type=spreadsheet.MEDIA_TYPE, headers={"Content-Disposition": f'attachment; filename="{name}"'})


def _optimization_response(result: OptimizationResult) -> OptimizationResponse:
    return OptimizationResponse(
        moves=[BillMoveResponse(item_id=move.item_id, bill_name=move.bill_name, original_date=move.original_date, new_date=move.new_date, after_min_balance=move.after_min_balance, after_negative_days=move.after_negative_days) for move in result.moves],
        before_min_balance=result.before_min_balance,
        after_min_balance=result.after_min_balance,
        before_negative_days=result.before_negative_days,
        after_negative_days=result.after_negative_days,
        recommendation=result.recommendation,
    )


@app.get("/api/v1/accounts/{account_id}/optimization", response_model=OptimizationResponse)
def saved_optimization(account_id: Id, http_request: Request, horizon_days: Horizon = MAX_HORIZON_DAYS, user_id: int = Depends(current_user_id)) -> OptimizationResponse:
    account = store.get_account(account_id, user_id)
    if account is None:
        raise HTTPException(status_code=404, detail="Account not found")
    if not auth_rate_limiter.allow(str(user_id), "optimization", OPTIMIZATIONS_PER_MINUTE, 60):
        warn_limit("suggestions for one person")
        raise HTTPException(status_code=429, detail="Too many requests. Wait a minute and try again.", headers={"Retry-After": "60"})
    with calculations.turn(_limit_calculations(http_request)):
        result = optimize_schedule(account, store.get_items(account_id, "income"), store.get_items(account_id, "bill"), horizon_days, store.get_core_overrides(account_id))
    return _optimization_response(result)
