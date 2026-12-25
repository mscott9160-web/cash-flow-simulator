"""End every sign-in and password reset link, by giving each user a new random session key.

Uses DATABASE_URL, like the API. Without it, --local uses DATABASE_PATH, or cashflow.db, for SQLite. Plans stay.
"""

import argparse
import os
from pathlib import Path
import sys

from sqlalchemy import make_url, text

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.storage import ScenarioStore, new_session_key  # noqa: E402


def describe_target(url: str) -> str:
    """Which database, without the user name, password, or other options."""
    if "://" not in url:
        return f"SQLite file {url.replace(chr(92), '/')}"  # A plain path, as ScenarioStore treats it.
    parsed = make_url(url)
    if parsed.get_backend_name() == "sqlite":
        return f"SQLite file {parsed.database}"
    port = f":{parsed.port}" if parsed.port else ""
    return f"{parsed.get_backend_name()} database {parsed.database} on {parsed.host or 'the local socket'}{port}"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cancel-passwords", action="store_true", help="also cancel every password, so each person has to choose a new one with Forgot your password?")
    parser.add_argument("--local", action="store_true", help="allow running without DATABASE_URL, on the local SQLite file")
    parser.add_argument("--confirm", action="store_true", help="required, because this signs everyone out")
    args = parser.parse_args()
    if not args.confirm:
        parser.error("this signs everyone out; add --confirm to continue")
    url = os.getenv("DATABASE_URL", "").strip()
    if not url and not args.local:
        parser.error("DATABASE_URL is not set; set it to the database to change, or add --local for the local SQLite file")
    target = url or os.getenv("DATABASE_PATH", "cashflow.db").strip() or "cashflow.db"
    print("Target:", describe_target(target), flush=True)  # Before anything changes, so a wrong target is visible.

    store = ScenarioStore(target)
    # One transaction, so either every user gets a new key or nobody does.
    with store._connect() as database:
        cancelled = database.execute(text("UPDATE users SET password_hash = '' WHERE expires_at IS NULL")).rowcount if args.cancel_passwords else None
        user_ids = database.execute(text("SELECT id FROM users")).scalars().all()
        for user_id in user_ids:
            # token_version too, so the previous version of the API also refuses the old sign-ins after a rollback.
            database.execute(text("UPDATE users SET session_key = :key, token_version = token_version + 1 WHERE id = :user_id"), {"key": new_session_key(), "user_id": user_id})
    # Only now, after the changes are saved.
    if cancelled is not None:
        print(cancelled, "passwords cancelled")
    print(len(user_ids), "users signed out")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
