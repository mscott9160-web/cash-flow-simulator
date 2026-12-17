import os
import subprocess
import sys
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, make_url, text

import backend.auth as auth
from backend.storage import ScenarioStore


# Set this to a PostgreSQL server for tests, as CI does, and every store in the tests uses it instead of SQLite.
POSTGRES = os.getenv("TEST_POSTGRES_URL")


def pytest_configure(config):
    config.addinivalue_line("markers", "sqlite_only: about files from older versions, which only SQLite has")


def pytest_collection_modifyitems(items):
    for item in items:
        if POSTGRES and item.get_closest_marker("sqlite_only"):
            item.add_marker(pytest.mark.skip(reason="Only for SQLite"))


@pytest.fixture(autouse=True)
def fresh_limits():
    for memory in (auth.auth_rate_limiter, auth.sign_in_limiter, auth.email_limiter, auth.familiar_networks):
        memory.clear()


def _admin(statement):
    engine = create_engine(POSTGRES, isolation_level="AUTOCOMMIT")
    with engine.connect() as connection:
        connection.execute(text(statement))
    engine.dispose()


def migrate(url, revision="head"):
    """In its own process, because Alembic changes this one's logging."""
    root = Path(__file__).parents[2]
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", revision], cwd=root, env={**os.environ, "DATABASE_URL": url}, check=True, capture_output=True, timeout=60)


@pytest.fixture(scope="session")
def postgres_database():
    """Makes databases for one test, empty or with every migration."""
    prefix = f"test_{uuid4().hex[:8]}"
    made = []

    def make(template=None):
        name = f"{prefix}_{len(made)}"
        _admin(f"CREATE DATABASE {name}" + (f" TEMPLATE {template}" if template else ""))
        made.append(name)
        return make_url(POSTGRES).set(database=name).render_as_string(hide_password=False)

    migrate(make())
    make.migrated = made[0]
    make.drop_after = lambda count: [_admin(f"DROP DATABASE IF EXISTS {name} WITH (FORCE)") for name in made[count:]]
    make.count = lambda: len(made)
    yield make
    make.drop_after(0)


if POSTGRES:

    @pytest.fixture(autouse=True)
    def stores_use_postgres(postgres_database, monkeypatch):
        urls, before = {}, postgres_database.count()

        def url_for(path):
            if "://" in path:
                return path
            if path not in urls:
                urls[path] = postgres_database(postgres_database.migrated)
            return urls[path]

        monkeypatch.setattr(ScenarioStore, "_url_for", staticmethod(url_for))
        yield
        postgres_database.drop_after(before)
