from datetime import datetime, timedelta, timezone
from collections import OrderedDict, deque
from ipaddress import ip_address, ip_network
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


class AuthRateLimiter:
    MAX_TRACKED = 10_000

    def __init__(self) -> None:
        self._attempts: OrderedDict[tuple[str, str], deque[float]] = OrderedDict()
        self._lock = Lock()

    def allow(self, key: str, action: str, maximum: int, window_seconds: int) -> bool:
        now = monotonic()
        cutoff = now - window_seconds
        with self._lock:
            attempts = self._attempts.setdefault((key, action), deque())
            self._attempts.move_to_end((key, action))
            if len(self._attempts) > self.MAX_TRACKED:
                self._attempts.popitem(last=False)  # Least recently seen, so memory stays bounded.
            while attempts and attempts[0] <= cutoff:
                attempts.popleft()
            if len(attempts) >= maximum:
                return False
            attempts.append(now)
            return True

    def clear(self) -> None:
        with self._lock:
            self._attempts.clear()


auth_rate_limiter = AuthRateLimiter()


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


def enforce_auth_rate_limit(request: Request, action: str, maximum: int, window_seconds: int, ip_header: str | None = None) -> None:
    if not auth_rate_limiter.allow(client_key(request, ip_header), action, maximum, window_seconds):
        raise HTTPException(status_code=429, detail="Too many authentication attempts", headers={"Retry-After": str(window_seconds)})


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
    version: int


# The audience keeps each kind of token from working as another.
RESET_AUDIENCE = "password-reset"
SIGN_UP_AUDIENCE = "sign-up"
EMAIL_LINK_LIFETIME = timedelta(hours=1)


def create_access_token(user_id: int, secret: str, version: int = 0) -> str:
    expires_at = datetime.now(timezone.utc) + timedelta(hours=24)
    return jwt.encode({"sub": str(user_id), "ver": version, "exp": expires_at}, secret, algorithm="HS256")


def create_reset_token(user_id: int, secret: str, version: int) -> str:
    """A reset changes the user's version, so using one link also cancels every other link and sign-in."""
    expires_at = datetime.now(timezone.utc) + EMAIL_LINK_LIFETIME
    return jwt.encode({"sub": str(user_id), "ver": version, "aud": RESET_AUDIENCE, "exp": expires_at}, secret, algorithm="HS256")


def read_reset_token(token: str, secret: str) -> TokenClaims | None:
    try:
        payload = jwt.decode(token, secret, algorithms=["HS256"], audience=RESET_AUDIENCE, options={"require": ["exp", "aud", "sub"]})
        return TokenClaims(int(payload["sub"]), int(payload["ver"]))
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
        version = int(payload.get("ver", 0))  # Tokens issued before versions existed.
    except (jwt.InvalidTokenError, KeyError, TypeError, ValueError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid authentication credentials", headers={"WWW-Authenticate": "Bearer"})
    if user_id <= 0:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid authentication credentials", headers={"WWW-Authenticate": "Bearer"})
    return TokenClaims(user_id, version)