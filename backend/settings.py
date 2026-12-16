import os
import re
from dataclasses import dataclass


def plain_address(value: str) -> str | None:
    """Refuse names, lists, and other text that a mail service might act on, such as "Click here <a@example.com>"."""
    email = value.strip().lower()
    if len(email) > 254 or not re.fullmatch(r"[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+", email):
        return None
    return email


# Published in this repository, so anyone could sign in as anyone with them.
PUBLIC_SECRETS = {"local-development-auth-secret-32-bytes", "replace-with-a-long-random-secret", "local-compose-secret-change-me"}
MIN_SECRET_LENGTH = 32

# A misspelled name must not quietly open a production site, so anything else stops startup.
ENVIRONMENTS = ("development", "staging", "aws-demo", "production", "prod")


def _choice(name: str, default: str, other: str) -> str:
    value = os.getenv(name, "").strip().lower() or default
    if value not in {default, other}:
        raise ValueError(f"{name} must be {default} or {other}")
    return value


def _invited_emails() -> frozenset[str]:
    invited = set()
    for position, entry in enumerate(os.getenv("INVITED_EMAILS", "").replace(",", " ").split(), start=1):
        email = plain_address(entry)
        # These are valid in an address, but here they are a wildcard or a typing mistake.
        if email is None or "*" in email or ".." in email or email.startswith("'"):  # The address itself stays out of the logs.
            raise ValueError(f"INVITED_EMAILS entry {position} is not an email address")
        invited.add(email)
    return frozenset(invited)


@dataclass(frozen=True)
class Settings:
    database_path: str = "cashflow.db"
    database_url: str | None = None
    cors_origins: tuple[str, ...] = ("http://localhost:5173",)
    auth_secret: str = "local-development-auth-secret-32-bytes"
    environment: str = "development"
    auth_rate_limit_max_attempts: int = 10
    auth_rate_limit_window_seconds: int = 900
    # Set only where the host's proxy supplies this header and rejects a client's own value.
    client_ip_header: str | None = None
    # Where links in emails point.
    web_url: str = "http://localhost:5173"
    email_from: str = ""
    resend_api_key: str | None = None
    # Development only: a file that receives emails instead of sending them.
    email_outbox: str | None = None
    # New accounts are created from an emailed link instead of immediately.
    verify_email: bool = False
    # Only these addresses can create an account. None means anyone can.
    invited_emails: frozenset[str] | None = None
    # Visitors can open a temporary sample plan without an account.
    sample_data: bool = True

    @property
    def can_send_email(self) -> bool:
        return bool(self.resend_api_key or self.email_outbox)

    def can_sign_up(self, email: str) -> bool:
        return self.invited_emails is None or email in self.invited_emails

    @classmethod
    def from_environment(cls) -> "Settings":
        raw_database_url = os.getenv("DATABASE_URL", "").strip()
        database_path = os.getenv("DATABASE_PATH", cls.database_path).strip() or cls.database_path
        raw_origins = os.getenv("CORS_ORIGINS", ",".join(cls.cors_origins))
        cors_origins = tuple(origin.strip() for origin in raw_origins.split(",") if origin.strip())
        if "*" in cors_origins:
            raise ValueError("CORS_ORIGINS must contain explicit origins")
        environment = os.getenv("ENVIRONMENT", cls.environment).strip().lower()
        if environment not in ENVIRONMENTS:
            raise ValueError(f"ENVIRONMENT must be one of {', '.join(ENVIRONMENTS)}")
        is_production = environment in {"production", "prod"}
        auth_secret = os.getenv("AUTH_SECRET", "").strip()
        if not auth_secret:
            if environment != "development":  # The fallback below is public.
                raise ValueError("AUTH_SECRET is required outside development")
            auth_secret = cls.auth_secret
        if environment != "development" and (auth_secret in PUBLIC_SECRETS or len(auth_secret) < MIN_SECRET_LENGTH):
            raise ValueError(f"AUTH_SECRET must be a private random value of at least {MIN_SECRET_LENGTH} characters")
        client_ip_header = os.getenv("CLIENT_IP_HEADER", "").strip() or None
        if is_production and not raw_database_url:
            raise ValueError("DATABASE_URL is required in production, or a redeploy would erase every account")
        if is_production and not client_ip_header:
            raise ValueError("CLIENT_IP_HEADER is required in production, or every visitor would share one sign-in limit")
        try:
            auth_rate_limit_max_attempts = int(os.getenv("AUTH_RATE_LIMIT_MAX_ATTEMPTS", str(cls.auth_rate_limit_max_attempts)))
            auth_rate_limit_window_seconds = int(os.getenv("AUTH_RATE_LIMIT_WINDOW_SECONDS", str(cls.auth_rate_limit_window_seconds)))
        except ValueError as error:
            raise ValueError("AUTH_RATE_LIMIT_MAX_ATTEMPTS and AUTH_RATE_LIMIT_WINDOW_SECONDS must be integers") from error
        if auth_rate_limit_max_attempts < 1 or auth_rate_limit_window_seconds < 1:
            raise ValueError("AUTH_RATE_LIMIT_MAX_ATTEMPTS and AUTH_RATE_LIMIT_WINDOW_SECONDS must be positive")
        web_url = os.getenv("WEB_URL", "").strip().rstrip("/")
        email_from = os.getenv("EMAIL_FROM", "").strip()
        resend_api_key = os.getenv("RESEND_API_KEY", "").strip() or None
        if resend_api_key and not (email_from and web_url.startswith("https://")):
            raise ValueError("RESEND_API_KEY also needs EMAIL_FROM and an https WEB_URL")
        if resend_api_key and environment == "development":
            raise ValueError("RESEND_API_KEY also needs ENVIRONMENT, such as production, so a hosted site never runs with development settings")
        email_outbox = os.getenv("EMAIL_OUTBOX", "").strip() or None
        if email_outbox and environment != "development":
            raise ValueError("EMAIL_OUTBOX is for development only, because it saves sign-in links to a file")
        verify_email = _choice("VERIFY_EMAIL", "false", "true") == "true"
        if verify_email and not (resend_api_key or email_outbox):
            raise ValueError("VERIFY_EMAIL needs an email service")
        # Production stays closed unless it is opened on purpose.
        invite_only = _choice("SIGN_UP", *(("invited", "open") if is_production else ("open", "invited"))) == "invited"
        invited_emails = _invited_emails()
        if invite_only and not verify_email:
            raise ValueError("SIGN_UP=invited needs VERIFY_EMAIL=true, or anyone could use an invited address")
        if is_production and not verify_email:
            raise ValueError("VERIFY_EMAIL=true is required in production")
        if invited_emails and not invite_only:
            raise ValueError("INVITED_EMAILS is set, but SIGN_UP is open to everyone. Remove the list or use SIGN_UP=invited")
        sample_data = _choice("SAMPLE_DATA", *(("false", "true") if is_production else ("true", "false"))) == "true"
        return cls(invited_emails=invited_emails if invite_only else None, sample_data=sample_data, verify_email=verify_email, web_url=web_url or cls.web_url, email_from=email_from, resend_api_key=resend_api_key, email_outbox=email_outbox, database_path=database_path, database_url=raw_database_url or None, cors_origins=cors_origins, auth_secret=auth_secret, environment=environment, auth_rate_limit_max_attempts=auth_rate_limit_max_attempts, auth_rate_limit_window_seconds=auth_rate_limit_window_seconds, client_ip_header=client_ip_header)