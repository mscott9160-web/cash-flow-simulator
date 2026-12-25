from datetime import datetime, timedelta, timezone
from collections import OrderedDict, deque
import gzip
import hashlib
from ipaddress import ip_address, ip_network
import logging
from pathlib import Path
from threading import Lock
from time import monotonic
from typing import NamedTuple

import bcrypt
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi import Request

from .settings import Settings


bearer_scheme = HTTPBearer(auto_error=False)
logger = logging.getLogger("cashflow.auth")


def warn_limit(what: str) -> None:
    """For limits on one person, address, or network. Never say which one."""
    logger.warning("limit reached: %s", what)


class AuthRateLimiter:
    MAX_TRACKED = 10_000

    def __init__(self) -> None:
        self._attempts: OrderedDict[tuple[str, str], deque[float]] = OrderedDict()
        self._lock = Lock()

    def allow(self, key: str, action: str, maximum: int, window_seconds: int) -> bool:
        return self.allow_all((key, action, maximum, window_seconds))

    def allow_all(self, *limits: tuple[str, str, int, int]) -> bool:
        """Count one attempt against every limit, or against none of them if any is used up."""
        with self._lock:
            now = monotonic()
            for key, action, maximum, window_seconds in limits:
                attempts = self._attempts.get((key, action))
                if attempts is None:
                    continue
                self._attempts.move_to_end((key, action))
                while attempts and attempts[0] <= now - window_seconds:
                    attempts.popleft()
                if len(attempts) >= maximum:
                    return False
            for key, action, *_ in limits:
                self._attempts.setdefault((key, action), deque()).append(now)
                if len(self._attempts) > self.MAX_TRACKED:
                    self._attempts.popitem(last=False)  # Least recently seen, so memory stays bounded.
            return True

    def undo(self, *limits: tuple[str, str, int, int]) -> None:
        """Take back one attempt that was allowed."""
        with self._lock:
            for key, action, *_ in limits:
                if attempts := self._attempts.get((key, action)):
                    attempts.pop()

    def forget(self, key: str, action: str) -> None:
        with self._lock:
            self._attempts.pop((key, action), None)

    def clear(self) -> None:
        with self._lock:
            self._attempts.clear()


class FamiliarNetworks:
    """Remembers where each person has signed in, so guesses from elsewhere cannot lock them out."""

    MAX_USERS = 10_000
    MAX_NETWORKS = 20  # For each person, so nobody can push out everyone else's.

    def __init__(self) -> None:
        self._networks: OrderedDict[int, deque[str]] = OrderedDict()
        self._lock = Lock()

    def add(self, user_id: int, network: str) -> None:
        with self._lock:
            networks = self._networks.setdefault(user_id, deque(maxlen=self.MAX_NETWORKS))
            self._networks.move_to_end(user_id)
            if network in networks:
                networks.remove(network)
            networks.append(network)
            if len(self._networks) > self.MAX_USERS:
                self._networks.popitem(last=False)

    def knows(self, user_id: int, network: str) -> bool:
        with self._lock:
            return network in self._networks.get(user_id, ())

    def forget(self, user_id: int) -> None:
        with self._lock:
            self._networks.pop(user_id, None)

    def clear(self) -> None:
        with self._lock:
            self._networks.clear()


auth_rate_limiter = AuthRateLimiter()
# Separate, so a flood of visitors cannot push these counts out of memory.
sign_in_limiter = AuthRateLimiter()
email_limiter = AuthRateLimiter()
familiar_networks = FamiliarNetworks()


def client_key(request: Request, ip_header: str | None) -> str:
    """Identify a visitor. Behind a proxy the socket address is the proxy's, which every visitor shares."""
    peer = request.client.host if request.client else "unknown"
    try:
        address = ip_address(request.headers.get(ip_header, "").strip() if ip_header else peer)
    except ValueError:
        return peer
    if address.version == 6 and address.ipv4_mapped:
        address = address.ipv4_mapped
    if address.version == 6:
        # One IPv6 visitor usually controls a whole /64, so limit the network rather than the address.
        return str(ip_network((address, 64), strict=False))
    return str(address)


def home_network(network: str) -> str:
    """One home can have a whole IPv6 /56, which is 256 of the networks above."""
    return str(ip_network(network).supernet(new_prefix=56)) if network.endswith("/64") else network


def enforce_auth_rate_limit(request: Request, action: str, maximum: int, window_seconds: int, ip_header: str | None = None) -> None:
    if not auth_rate_limiter.allow(client_key(request, ip_header), action, maximum, window_seconds):
        warn_limit(f"{action} from one network")
        raise HTTPException(status_code=429, detail="Too many authentication attempts", headers={"Retry-After": str(window_seconds)})


# Django's list, created by Royce Williams. Left out: entries under 8 characters, repeats, encoded entries, and mail domains.
# THIRD-PARTY-NOTICES.txt has the details and license. Compressed because many entries are offensive.
_COMMON_PASSWORDS = frozenset(gzip.decompress(Path(__file__).with_name("common-passwords.txt.gz").read_bytes()).decode().splitlines())


def is_common_password(password: str) -> bool:
    return password.strip().lower() in _COMMON_PASSWORDS


def _bcrypt_input(password: str) -> bytes:
    # bcrypt uses only the first 72 bytes and refuses more. Accented letters and emoji take several bytes each.
    return password.encode()[:72]


def hash_password(password: str) -> str:
    return bcrypt.hashpw(_bcrypt_input(password), bcrypt.gensalt()).decode()


_UNUSED_HASH = hash_password("no account has this password")


def verify_password(password: str, password_hash: str | None) -> bool:
    """Takes as long for an address with no account, so the delay does not reveal which addresses have one."""
    if not password_hash:  # No such user, or a sample-data user, which nobody can sign in to.
        bcrypt.checkpw(_bcrypt_input(password), _UNUSED_HASH.encode())
        return False
    return bcrypt.checkpw(_bcrypt_input(password), password_hash.encode())


class TokenClaims(NamedTuple):
    user_id: int
    key: str  # The user's random session key. A token only works while it matches the saved one.


# The audience keeps each kind of token from working as another.
RESET_AUDIENCE = "password-reset"
SIGN_UP_AUDIENCE = "sign-up"
EMAIL_LINK_HOURS = 6  # Also how long each email counts toward its address's limit.
# The extra minutes cover slow delivery, so an old link still works when the next one arrives.
EMAIL_LINK_LIFETIME = timedelta(hours=EMAIL_LINK_HOURS, minutes=5)


def secret_fingerprint(secret: str) -> str:
    """The first 8 hex digits of the secret's SHA-256, enough to tell two secrets apart and too short to help find one."""
    return hashlib.sha256(secret.encode()).hexdigest()[:8]


def _key(payload: dict) -> str:
    key = payload["key"]
    if not isinstance(key, str) or not key:
        raise ValueError("no session key")
    return key


def create_access_token(user_id: int, secret: str, key: str) -> str:
    """Tokens carry a random per-user key, so a reused account number can never match an older sign-in."""
    expires_at = datetime.now(timezone.utc) + timedelta(hours=24)
    return jwt.encode({"sub": str(user_id), "key": key, "exp": expires_at}, secret, algorithm="HS256")


def create_reset_token(user_id: int, secret: str, key: str) -> str:
    """A reset gives the user a new key, so using one link also cancels every other link and sign-in."""
    expires_at = datetime.now(timezone.utc) + EMAIL_LINK_LIFETIME
    return jwt.encode({"sub": str(user_id), "key": key, "aud": RESET_AUDIENCE, "exp": expires_at}, secret, algorithm="HS256")


def read_reset_token(token: str, secret: str) -> TokenClaims | None:
    try:
        payload = jwt.decode(token, secret, algorithms=["HS256"], audience=RESET_AUDIENCE, options={"require": ["exp", "aud", "sub"]})
        return TokenClaims(int(payload["sub"]), _key(payload))
    except (jwt.InvalidTokenError, KeyError, TypeError, ValueError):
        return None


def create_sign_up_token(email: str, secret: str) -> str:
    """Proves that whoever holds it received email at this address."""
    expires_at = datetime.now(timezone.utc) + EMAIL_LINK_LIFETIME
    return jwt.encode({"sub": email, "aud": SIGN_UP_AUDIENCE, "exp": expires_at}, secret, algorithm="HS256")


def read_sign_up_token(token: str, secret: str) -> str | None:
    try:
        return jwt.decode(token, secret, algorithms=["HS256"], audience=SIGN_UP_AUDIENCE, options={"require": ["exp", "aud", "sub"]})["sub"]
    except jwt.InvalidTokenError:
        return None


def access_claims(credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme)) -> TokenClaims:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required", headers={"WWW-Authenticate": "Bearer"})
    try:
        payload = jwt.decode(credentials.credentials, Settings.from_environment().auth_secret, algorithms=["HS256"])
        user_id = int(payload["sub"])
        key = _key(payload)
    except (jwt.InvalidTokenError, KeyError, TypeError, ValueError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid authentication credentials", headers={"WWW-Authenticate": "Bearer"})
    if user_id <= 0:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid authentication credentials", headers={"WWW-Authenticate": "Bearer"})
    return TokenClaims(user_id, key)