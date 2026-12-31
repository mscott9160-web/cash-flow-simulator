from contextlib import contextmanager
from datetime import date, datetime, timezone
from dataclasses import dataclass
from decimal import Decimal
import logging
import secrets
from typing import Iterator, Mapping, NamedTuple

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.engine import Connection, Engine

from .core.models import Account, Bill, BillOccurrenceOverride, Flexibility, IncomeSource, RecurrenceRule, RecurrenceType
from .settings import Settings


logger = logging.getLogger("cashflow.storage")


def new_session_key() -> str:
    """Every sign-in and reset link carries the user's key. A new one ends them all."""
    return secrets.token_urlsafe(16)


def fill_missing_session_keys(connection: Connection) -> int:
    """Give each user without a key a different random one. A loop, so it works the same in SQLite and PostgreSQL."""
    user_ids = connection.execute(text("SELECT id FROM users WHERE session_key IS NULL OR session_key = ''")).scalars().all()
    for user_id in user_ids:
        connection.execute(text("UPDATE users SET session_key = :key WHERE id = :user_id"), {"key": new_session_key(), "user_id": user_id})
    return len(user_ids)


class NewUser(NamedTuple):
    user_id: int
    session_key: str


def _log_deleted(user_ids: list[int]) -> None:
    """Call this after the change is saved. The number alone does not say who it was."""
    for user_id in user_ids:
        logger.info("deleted user %s", user_id)


@dataclass(frozen=True)
class ItemRecord:
    item_id: int
    kind: str
    item: IncomeSource | Bill
    enabled: bool

    @property
    def id(self) -> int:
        return self.item_id


StoredItem = ItemRecord


class ScenarioStore:
    """Persistence adapter that keeps the API contract independent of the SQL dialect."""

    def __init__(self, path: str | None = None):
        settings = Settings.from_environment()
        self.path = path or settings.database_url or settings.database_path
        self._engine: Engine | None = None
        self._engine_url: str | None = None
        self._initialize()

    @staticmethod
    def _url_for(path: str) -> str:
        if "://" in path:
            return path
        if path == ":memory:":
            return "sqlite:///:memory:"
        return f"sqlite:///{path.replace(chr(92), '/') }"

    def _get_engine(self) -> Engine:
        url = self._url_for(self.path)
        if self._engine is None or self._engine_url != url:
            if self._engine is not None:
                self._engine.dispose()
            self._engine = create_engine(url, pool_pre_ping=True, hide_parameters=True)  # Keep user data out of logged errors.
            self._engine_url = url
            if url.startswith("sqlite:"):
                event.listen(self._engine, "connect", self._enable_sqlite_foreign_keys)
        return self._engine

    @staticmethod
    def _enable_sqlite_foreign_keys(dbapi_connection, connection_record) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys = ON")
        cursor.close()

    @contextmanager
    def _connect(self) -> Iterator[Connection]:
        with self._get_engine().begin() as connection:
            yield connection

    def _initialize(self) -> None:
        engine = self._get_engine()
        id_type = "SERIAL" if engine.dialect.name == "postgresql" else "INTEGER"
        # SQLite otherwise reuses a deleted user's id, which would let their unexpired token reach the next user's data.
        user_id_suffix = " AUTOINCREMENT" if engine.dialect.name == "sqlite" else ""
        # The API always sets the key itself. The defaults match the migration, for the previous version of the API after a rollback:
        # in SQLite an empty key never matches a sign-in and is filled on the next start, and PostgreSQL makes a random one.
        key_default = "gen_random_uuid()::text" if engine.dialect.name == "postgresql" else "''"
        with engine.begin() as connection:
            connection.execute(text(f"CREATE TABLE IF NOT EXISTS users (id {id_type} PRIMARY KEY{user_id_suffix}, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, expires_at TEXT, last_sign_in_at TEXT, token_version INTEGER NOT NULL DEFAULT 0, session_key TEXT NOT NULL DEFAULT {key_default})"))
            connection.execute(text(f"CREATE TABLE IF NOT EXISTS accounts (id {id_type} PRIMARY KEY, user_id INTEGER, starting_balance TEXT NOT NULL, as_of TEXT NOT NULL, cushion TEXT NOT NULL DEFAULT '0', day_complete INTEGER NOT NULL DEFAULT 0)"))
            connection.execute(text(f"""CREATE TABLE IF NOT EXISTS items (
                id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                kind TEXT NOT NULL CHECK(kind IN ('income', 'bill')), name TEXT NOT NULL, amount TEXT NOT NULL,
                variance_pct TEXT NOT NULL, recurrence_kind TEXT NOT NULL, recurrence_anchor TEXT NOT NULL,
                day_of_month INTEGER, second_day_of_month INTEGER, flexibility TEXT, window_start INTEGER,
                window_end INTEGER, enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)))"""))
            connection.execute(text(f"""CREATE TABLE IF NOT EXISTS overrides (
                id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, occurrence_date TEXT NOT NULL,
                new_date TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                paid_early INTEGER NOT NULL DEFAULT 0, in_balance INTEGER NOT NULL DEFAULT 0, UNIQUE(account_id, item_id, occurrence_date))"""))
            if engine.dialect.name == "sqlite":
                columns = {column["name"] for column in inspect(connection).get_columns("items")}
                if "enabled" not in columns:
                    connection.execute(text("ALTER TABLE items ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1"))
                user_columns = {column["name"] for column in inspect(connection).get_columns("users")}
                if "expires_at" not in user_columns:
                    connection.execute(text("ALTER TABLE users ADD COLUMN expires_at TEXT"))
                if "last_sign_in_at" not in user_columns:
                    connection.execute(text("ALTER TABLE users ADD COLUMN last_sign_in_at TEXT"))
                    # Existing users get a full retention period from now.
                    connection.execute(text("UPDATE users SET last_sign_in_at = :now WHERE expires_at IS NULL"), {"now": self._timestamp(datetime.now(timezone.utc))})
                # No longer read, since session_key took its place. Still raised wherever the key changes, so the previous version
                # of the API, after a rollback, also refuses sign-ins that were ended. A later change can remove it.
                if "token_version" not in user_columns:
                    connection.execute(text("ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0"))
                if "session_key" not in user_columns:
                    # SQLite can add a required column only with a default. Nothing matches an empty key, and the line below replaces it.
                    connection.execute(text("ALTER TABLE users ADD COLUMN session_key TEXT NOT NULL DEFAULT ''"))
                fill_missing_session_keys(connection)
                account_columns = {column["name"] for column in inspect(connection).get_columns("accounts")}
                if "user_id" not in account_columns:
                    connection.execute(text("ALTER TABLE accounts ADD COLUMN user_id INTEGER"))
                if "cushion" not in account_columns:
                    connection.execute(text("ALTER TABLE accounts ADD COLUMN cushion TEXT NOT NULL DEFAULT '0'"))
                if "day_complete" not in account_columns:
                    connection.execute(text("ALTER TABLE accounts ADD COLUMN day_complete INTEGER NOT NULL DEFAULT 0"))
                override_columns = {column["name"] for column in inspect(connection).get_columns("overrides")}
                if "paid_early" not in override_columns:
                    connection.execute(text("ALTER TABLE overrides ADD COLUMN paid_early INTEGER NOT NULL DEFAULT 0"))
                if "in_balance" not in override_columns:
                    connection.execute(text("ALTER TABLE overrides ADD COLUMN in_balance INTEGER NOT NULL DEFAULT 0"))

    def check_ready(self) -> None:
        self._initialize()
        with self._connect() as connection:
            connection.execute(text("SELECT 1")).scalar_one()

    def create_user(self, email: str, password_hash: str) -> NewUser | None:
        """Returns None if the email is taken."""
        with self._connect() as connection:
            return self._insert_user(connection, email, password_hash, last_sign_in_at=self._timestamp(datetime.now(timezone.utc)))

    @staticmethod
    def _insert_user(connection: Connection, email: str, password_hash: str, expires_at: str | None = None, last_sign_in_at: str | None = None) -> NewUser | None:
        key = new_session_key()
        result = connection.execute(text("INSERT INTO users (email, password_hash, expires_at, last_sign_in_at, session_key) VALUES (:email, :password_hash, :expires_at, :last_sign_in_at, :key) ON CONFLICT (email) DO NOTHING RETURNING id"), {"email": email, "password_hash": password_hash, "expires_at": expires_at, "last_sign_in_at": last_sign_in_at, "key": key})
        user_id = result.scalar_one_or_none()
        return None if user_id is None else NewUser(int(user_id), key)

    def create_sample_user(self, email: str, expires_at: datetime, account: Account, incomes: list[IncomeSource], bills: list[Bill]) -> tuple[int, int, str]:
        """Create a temporary user with a complete plan, or nothing at all. Returns the user, the plan, and the user's session key."""
        with self._connect() as connection:
            # An empty password hash means nobody can sign in to this user.
            user_id, key = self._insert_user(connection, email, "", self._timestamp(expires_at))
            account_id = self._insert_account(connection, account, user_id)
            for item in [*incomes, *bills]:
                self._insert_item(connection, account_id, item)
        return user_id, account_id, key

    @staticmethod
    def _timestamp(moment: datetime) -> str:
        return moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    def delete_expired_users(self, now: datetime, keep: int) -> int:
        """Delete expired sample users and their data, plus the oldest ones beyond `keep`. Users without an expiry are never touched."""
        doomed = """SELECT id FROM users WHERE expires_at IS NOT NULL AND (expires_at <= :now
            OR id <= (SELECT id FROM users WHERE expires_at IS NOT NULL ORDER BY id DESC LIMIT 1 OFFSET :keep))"""
        with self._connect() as connection:
            deleted = self._delete_users(connection, doomed, {"now": self._timestamp(now), "keep": keep})
        _log_deleted(deleted)
        return len(deleted)

    def delete_inactive_users(self, last_sign_in_before: datetime) -> int:
        """Delete regular users who have not signed in since the given time, with all their data.

        Sample users are never touched.
        """
        # Writing to the rows locks them, so someone signing in right now is either kept or turned away, never half deleted.
        doomed = "UPDATE users SET last_sign_in_at = last_sign_in_at WHERE expires_at IS NULL AND last_sign_in_at < :cutoff RETURNING id"
        with self._connect() as connection:
            # Users with no recorded sign-in start a full period now.
            connection.execute(text("UPDATE users SET last_sign_in_at = :now WHERE expires_at IS NULL AND last_sign_in_at IS NULL"), {"now": self._timestamp(datetime.now(timezone.utc))})
            deleted = self._delete_users(connection, doomed, {"cutoff": self._timestamp(last_sign_in_before)})
        _log_deleted(deleted)
        return len(deleted)

    @staticmethod
    def _delete_users(connection: Connection, query: str, params: dict) -> list[int]:
        user_ids = [{"user_id": row[0]} for row in connection.execute(text(query), params)]
        if user_ids:
            connection.execute(text("DELETE FROM accounts WHERE user_id = :user_id"), user_ids)
            connection.execute(text("DELETE FROM users WHERE id = :user_id"), user_ids)
        return [row["user_id"] for row in user_ids]

    def record_sign_in(self, user_id: int) -> bool:
        """Restart the user's retention period. Returns False if the user no longer exists."""
        with self._connect() as connection:
            result = connection.execute(text("UPDATE users SET last_sign_in_at = :now WHERE id = :user_id"), {"now": self._timestamp(datetime.now(timezone.utc)), "user_id": user_id})
            return result.rowcount == 1

    def get_user_by_email(self, email: str) -> Mapping | None:
        with self._connect() as connection:
            return connection.execute(text("SELECT id, email, password_hash, expires_at, session_key FROM users WHERE email = :email"), {"email": email}).mappings().first()

    def login_email(self, user_id: int) -> str | None:
        """Sample users have only a made-up address, so they get None."""
        with self._connect() as connection:
            return connection.execute(text("SELECT email FROM users WHERE id = :user_id AND expires_at IS NULL"), {"user_id": user_id}).scalar_one_or_none()

    def user_exists(self, user_id: int) -> bool:
        with self._connect() as connection:
            return connection.execute(text("SELECT 1 FROM users WHERE id = :user_id"), {"user_id": user_id}).first() is not None

    def session_key(self, user_id: int) -> str | None:
        """Sign-ins carrying any other key have ended. Returns None if the user does not exist."""
        with self._connect() as connection:
            return connection.execute(text("SELECT session_key FROM users WHERE id = :user_id"), {"user_id": user_id}).scalar_one_or_none()

    def reset_password(self, user_id: int, key: str, password_hash: str) -> str | None:
        """Change the password and end every sign-in and reset link. Returns the user's email, or None if the key is no longer current."""
        with self._connect() as connection:
            result = connection.execute(
                text("UPDATE users SET password_hash = :password_hash, session_key = :new_key, token_version = token_version + 1 WHERE id = :user_id AND session_key = :key AND expires_at IS NULL RETURNING email"),
                {"password_hash": password_hash, "new_key": new_session_key(), "user_id": user_id, "key": key},
            )
            return result.scalar_one_or_none()

    def end_sessions(self, user_id: int) -> bool:
        """End every sign-in and reset link for the user, without changing the password. Returns False if the user does not exist."""
        with self._connect() as connection:
            result = connection.execute(text("UPDATE users SET session_key = :key, token_version = token_version + 1 WHERE id = :user_id"), {"key": new_session_key(), "user_id": user_id})
            return result.rowcount == 1

    def create_account(self, account: Account, user_id: int | None = None) -> int:
        with self._connect() as connection:
            return self._insert_account(connection, account, user_id)

    @staticmethod
    def _insert_account(connection: Connection, account: Account, user_id: int | None) -> int:
        result = connection.execute(text("INSERT INTO accounts (user_id, starting_balance, as_of, cushion, day_complete) VALUES (:user_id, :starting_balance, :as_of, :cushion, :day_complete) RETURNING id"), {"user_id": user_id, "starting_balance": str(account.starting_balance), "as_of": account.as_of.isoformat(), "cushion": str(account.cushion), "day_complete": int(account.day_complete)})
        return int(result.scalar_one())

    def update_account(self, account_id: int, user_id: int, account: Account) -> bool:
        """Change the balance, its date, and whether that day is complete. The cushion stays, because older apps do not send one.

        A payment marked as already in the balance was about the balance this replaces. A new amount or date clears that answer,
        so it is counted again like any other. Saving the same amount and date again, or only whether the day is complete, keeps it.
        """
        with self._connect() as connection:
            old = connection.execute(
                text(f"SELECT starting_balance, as_of FROM accounts WHERE id = :account_id AND user_id = :user_id{self._lock(connection)}"),
                {"account_id": account_id, "user_id": user_id},
            ).mappings().first()
            if old is None:
                return False
            connection.execute(
                text("UPDATE accounts SET starting_balance = :starting_balance, as_of = :as_of, day_complete = :day_complete WHERE id = :account_id AND user_id = :user_id"),
                {"starting_balance": str(account.starting_balance), "as_of": account.as_of.isoformat(), "day_complete": int(account.day_complete), "account_id": account_id, "user_id": user_id},
            )
            if Decimal(old["starting_balance"]) != account.starting_balance or old["as_of"] != account.as_of.isoformat():
                connection.execute(text("UPDATE overrides SET in_balance = 0 WHERE account_id = :account_id AND in_balance = 1"), {"account_id": account_id})
            return True

    @staticmethod
    def _lock(connection: Connection) -> str:
        """Holds a plan's row until the change is saved, so a new balance and a payment marked in it are saved one after the other.

        SQLite needs none: it saves one change at a time, and the statement that saves a mark reads the balance date itself.
        """
        return " FOR UPDATE" if connection.dialect.name == "postgresql" else ""

    def set_cushion(self, account_id: int, user_id: int, cushion: Decimal) -> bool:
        with self._connect() as connection:
            result = connection.execute(text("UPDATE accounts SET cushion = :cushion WHERE id = :account_id AND user_id = :user_id"), {"cushion": str(cushion), "account_id": account_id, "user_id": user_id})
            return result.rowcount == 1

    def _count(self, query: str, value: int) -> int:
        with self._connect() as connection:
            return int(connection.execute(text(query), {"value": value}).scalar_one())

    def count_accounts(self, user_id: int) -> int:
        return self._count("SELECT COUNT(*) FROM accounts WHERE user_id = :value", user_id)

    def count_items(self, account_id: int) -> int:
        return self._count("SELECT COUNT(*) FROM items WHERE account_id = :value", account_id)

    def count_overrides(self, account_id: int) -> int:
        return self._count("SELECT COUNT(*) FROM overrides WHERE account_id = :value", account_id)

    def get_account(self, account_id: int, user_id: int | None = None) -> Account | None:
        query = "SELECT starting_balance, as_of, cushion, day_complete FROM accounts WHERE id = :account_id"
        params = {"account_id": account_id}
        if user_id is not None:
            query += " AND user_id = :user_id"
            params["user_id"] = user_id
        with self._connect() as connection:
            row = connection.execute(text(query), params).mappings().first()
        return None if row is None else Account(Decimal(row["starting_balance"]), date.fromisoformat(row["as_of"]), Decimal(row["cushion"]), bool(row["day_complete"]))

    def latest_account_id(self, user_id: int) -> int | None:
        with self._connect() as connection:
            return connection.execute(text("SELECT MAX(id) FROM accounts WHERE user_id = :user_id"), {"user_id": user_id}).scalar_one()

    def delete_user(self, user_id: int) -> None:
        """Delete the login and everything it owns, including accounts the client no longer tracks."""
        with self._connect() as connection:
            connection.execute(text("DELETE FROM accounts WHERE user_id = :user_id"), {"user_id": user_id})
            result = connection.execute(text("DELETE FROM users WHERE id = :user_id"), {"user_id": user_id})
        if result.rowcount:
            _log_deleted([user_id])

    def create_income(self, account_id: int, income: IncomeSource, enabled: bool = True) -> int:
        with self._connect() as connection:
            return self._insert_item(connection, account_id, income, enabled)

    def create_bill(self, account_id: int, bill: Bill, enabled: bool = True) -> int:
        with self._connect() as connection:
            return self._insert_item(connection, account_id, bill, enabled)

    @staticmethod
    def _insert_item(connection: Connection, account_id: int, item: IncomeSource | Bill, enabled: bool = True) -> int:
        bill = item if isinstance(item, Bill) else None
        recurrence = item.recurrence
        values = {"account_id": account_id, "kind": "bill" if bill else "income", "name": item.name, "amount": str(item.amount), "variance_pct": str(item.variance_pct), "recurrence_kind": recurrence.kind.value, "recurrence_anchor": recurrence.anchor.isoformat(), "day_of_month": recurrence.day_of_month, "second_day_of_month": recurrence.second_day_of_month, "flexibility": bill.flexibility.value if bill else None, "window_start": bill.window_start if bill else None, "window_end": bill.window_end if bill else None, "enabled": int(enabled)}
        result = connection.execute(text("""INSERT INTO items (account_id, kind, name, amount, variance_pct, recurrence_kind, recurrence_anchor, day_of_month, second_day_of_month, flexibility, window_start, window_end, enabled)
            VALUES (:account_id, :kind, :name, :amount, :variance_pct, :recurrence_kind, :recurrence_anchor, :day_of_month, :second_day_of_month, :flexibility, :window_start, :window_end, :enabled) RETURNING id"""), values)
        return int(result.scalar_one())

    def get_items(self, account_id: int, kind: str) -> list[IncomeSource] | list[Bill]:
        return [record.item for record in self.list_items(account_id, kind) if record.enabled]

    def list_items(self, account_id: int, kind: str) -> list[ItemRecord]:
        with self._connect() as connection:
            rows = connection.execute(text("SELECT * FROM items WHERE account_id = :account_id AND kind = :kind ORDER BY id"), {"account_id": account_id, "kind": kind}).mappings().all()
        result = []
        for row in rows:
            recurrence = self._recurrence_from_row(row)
            if kind == "income":
                item = IncomeSource(row["name"], Decimal(row["amount"]), recurrence, Decimal(row["variance_pct"]))
            else:
                item = Bill(row["name"], Decimal(row["amount"]), recurrence, Flexibility(row["flexibility"]), Decimal(row["variance_pct"]), row["window_start"], row["window_end"], int(row["id"]))
            result.append(ItemRecord(int(row["id"]), kind, item, bool(row["enabled"])))
        return result

    @staticmethod
    def _recurrence_from_row(row: Mapping) -> RecurrenceRule:
        return RecurrenceRule(RecurrenceType(row["recurrence_kind"]), date.fromisoformat(row["recurrence_anchor"]), row["day_of_month"], row["second_day_of_month"])

    def _update_item(self, account_id: int, item_id: int, kind: str, name: str, amount: Decimal, variance_pct: Decimal, recurrence: RecurrenceRule, bill: Bill | None, enabled: bool) -> bool:
        values = {"name": name, "amount": str(amount), "variance_pct": str(variance_pct), "recurrence_kind": recurrence.kind.value, "recurrence_anchor": recurrence.anchor.isoformat(), "day_of_month": recurrence.day_of_month, "second_day_of_month": recurrence.second_day_of_month, "flexibility": bill.flexibility.value if bill else None, "window_start": bill.window_start if bill else None, "window_end": bill.window_end if bill else None, "enabled": int(enabled), "item_id": item_id, "account_id": account_id, "kind": kind}
        with self._connect() as connection:
            result = connection.execute(text("""UPDATE items SET name = :name, amount = :amount, variance_pct = :variance_pct, recurrence_kind = :recurrence_kind, recurrence_anchor = :recurrence_anchor, day_of_month = :day_of_month, second_day_of_month = :second_day_of_month, flexibility = :flexibility, window_start = :window_start, window_end = :window_end, enabled = :enabled WHERE id = :item_id AND account_id = :account_id AND kind = :kind"""), values)
            return result.rowcount == 1

    def update_income(self, account_id: int, item_id: int, income: IncomeSource, enabled: bool = True) -> bool:
        return self._update_item(account_id, item_id, "income", income.name, income.amount, income.variance_pct, income.recurrence, None, enabled)

    def update_bill(self, account_id: int, item_id: int, bill: Bill, enabled: bool = True) -> bool:
        return self._update_item(account_id, item_id, "bill", bill.name, bill.amount, bill.variance_pct, bill.recurrence, bill, enabled)

    def set_item_enabled(self, account_id: int, item_id: int, kind: str, enabled: bool) -> bool:
        with self._connect() as connection:
            result = connection.execute(text("UPDATE items SET enabled = :enabled WHERE id = :item_id AND account_id = :account_id AND kind = :kind"), {"enabled": int(enabled), "item_id": item_id, "account_id": account_id, "kind": kind})
            return result.rowcount == 1

    def delete_item(self, account_id: int, item_id: int, kind: str) -> bool:
        with self._connect() as connection:
            result = connection.execute(text("DELETE FROM items WHERE id = :item_id AND account_id = :account_id AND kind = :kind"), {"item_id": item_id, "account_id": account_id, "kind": kind})
            return result.rowcount == 1

    def create_override(self, account_id: int, item_id: int, occurrence_date: date, new_date: date, paid_early: bool = False, in_balance: bool = False) -> int | None:
        """Moves one payment of a bill, or with paid_early, records that the person paid it on new_date.

        in_balance: paid on the balance date, and the balance already includes it. It is saved only for a mark whose new_date is
        the balance date when it is saved, read in the same statement, so a new balance saved meanwhile cannot be missed.
        """
        with self._connect() as connection:
            connection.execute(text(f"SELECT id FROM accounts WHERE id = :account_id{self._lock(connection)}"), {"account_id": account_id})
            item = connection.execute(text("SELECT id FROM items WHERE id = :item_id AND account_id = :account_id AND kind = 'bill'"), {"item_id": item_id, "account_id": account_id}).first()
            if item is None:
                return None
            # Moving the same payment again makes it the latest change, so Undo takes back that one first.
            connection.execute(text("DELETE FROM overrides WHERE account_id = :account_id AND item_id = :item_id AND occurrence_date = :occurrence_date"), {"account_id": account_id, "item_id": item_id, "occurrence_date": occurrence_date.isoformat()})
            result = connection.execute(text("INSERT INTO overrides (account_id, item_id, occurrence_date, new_date, paid_early, in_balance) VALUES (:account_id, :item_id, :occurrence_date, :new_date, :paid_early, CASE WHEN :in_balance = 1 AND (SELECT as_of FROM accounts WHERE id = :account_id) = :new_date THEN 1 ELSE 0 END) ON CONFLICT (account_id, item_id, occurrence_date) DO UPDATE SET new_date = excluded.new_date, paid_early = excluded.paid_early, in_balance = excluded.in_balance RETURNING id"), {"account_id": account_id, "item_id": item_id, "occurrence_date": occurrence_date.isoformat(), "new_date": new_date.isoformat(), "paid_early": int(paid_early), "in_balance": int(paid_early and in_balance)})
            return int(result.scalar_one())

    def list_overrides(self, account_id: int) -> list[dict]:
        with self._connect() as connection:
            rows = connection.execute(text("""SELECT overrides.id, overrides.item_id, items.name, overrides.occurrence_date, overrides.new_date, overrides.created_at, overrides.paid_early, overrides.in_balance
                FROM overrides JOIN items ON items.id = overrides.item_id WHERE overrides.account_id = :account_id ORDER BY overrides.id"""), {"account_id": account_id}).mappings().all()
        return [{"id": int(row["id"]), "item_id": int(row["item_id"]), "bill_name": row["name"], "occurrence_date": date.fromisoformat(row["occurrence_date"]), "new_date": date.fromisoformat(row["new_date"]), "created_at": row["created_at"], "paid_early": bool(row["paid_early"]), "in_balance": bool(row["in_balance"])} for row in rows]

    def get_core_overrides(self, account_id: int) -> tuple[BillOccurrenceOverride, ...]:
        return tuple(BillOccurrenceOverride(item["bill_name"], item["occurrence_date"], item["new_date"], item["item_id"], item["paid_early"], item["in_balance"]) for item in self.list_overrides(account_id))

    def delete_override(self, account_id: int, override_id: int) -> bool:
        with self._connect() as connection:
            existing = connection.execute(text("SELECT id FROM overrides WHERE id = :override_id AND account_id = :account_id"), {"override_id": override_id, "account_id": account_id}).first()
            if existing is None:
                return False
            result = connection.execute(text("DELETE FROM overrides WHERE id = :override_id AND account_id = :account_id"), {"override_id": override_id, "account_id": account_id})
            return result.rowcount in {-1, 1}
