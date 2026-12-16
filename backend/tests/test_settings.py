import pytest

from backend.settings import Settings


def test_settings_use_defaults(monkeypatch):
    monkeypatch.delenv("DATABASE_PATH", raising=False)
    monkeypatch.delenv("CORS_ORIGINS", raising=False)

    assert Settings.from_environment() == Settings()


def test_settings_parse_database_path_and_origins(monkeypatch):
    monkeypatch.setenv("DATABASE_PATH", " /tmp/test.sqlite ")
    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:3000, https://app.example.com")

    settings = Settings.from_environment()

    assert settings.database_path == "/tmp/test.sqlite"
    assert settings.cors_origins == ("http://localhost:3000", "https://app.example.com")


def test_settings_parse_database_url(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", " postgresql+psycopg://cashflow:secret@localhost/cashflow ")

    settings = Settings.from_environment()

    assert settings.database_url == "postgresql+psycopg://cashflow:secret@localhost/cashflow"
    assert settings.database_path == "cashflow.db"


def test_settings_reject_wildcard_cors_origin(monkeypatch):
    monkeypatch.setenv("CORS_ORIGINS", "*")

    with pytest.raises(ValueError, match="explicit origins"):
        Settings.from_environment()


@pytest.mark.parametrize("environment", ["prodution", "live", "", "  "])
def test_settings_reject_an_unknown_environment(monkeypatch, environment):
    monkeypatch.setenv("ENVIRONMENT", environment)
    monkeypatch.setenv("AUTH_SECRET", "synthetic-secret-that-is-long-enough")

    with pytest.raises(ValueError, match="ENVIRONMENT must be one of"):
        Settings.from_environment()


def test_settings_reject_real_email_when_the_environment_was_forgotten(monkeypatch):
    for name, value in {"RESEND_API_KEY": "synthetic", "EMAIL_FROM": "a@example.com", "WEB_URL": "https://app.example.com"}.items():
        monkeypatch.setenv(name, value)
    monkeypatch.delenv("ENVIRONMENT", raising=False)

    with pytest.raises(ValueError, match="also needs ENVIRONMENT"):
        Settings.from_environment()


@pytest.mark.parametrize("environment", ["production", "staging", "aws-demo"])
def test_settings_require_auth_secret_outside_development(monkeypatch, environment):
    monkeypatch.setenv("ENVIRONMENT", environment)
    monkeypatch.delenv("AUTH_SECRET", raising=False)

    with pytest.raises(ValueError, match="AUTH_SECRET"):
        Settings.from_environment()