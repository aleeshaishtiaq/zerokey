"""TOTP step-up codes (RFC 6238) and the enrolment script."""

import base64
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlparse

import pytest

from src.data.risk_store import DatabaseRiskStore
from src.risk import enroll_totp, totp

# RFC 6238 appendix B, SHA-1: the ASCII secret "12345678901234567890", 8 digits.
RFC_KEY = b"12345678901234567890"
RFC_VECTORS = [
    (59, "94287082"),
    (1111111109, "07081804"),
    (1111111111, "14050471"),
    (1234567890, "89005924"),
    (2000000000, "69279037"),
    (20000000000, "65353130"),
]


@pytest.mark.parametrize(("unix_time", "expected"), RFC_VECTORS)
def test_rfc_6238_vectors(unix_time, expected):
    assert totp.hotp(RFC_KEY, totp.time_step(unix_time), digits=8) == expected


def test_six_digit_code_is_the_last_six_digits():
    secret = base64.b32encode(RFC_KEY).decode()
    assert totp.code_at(secret, 59) == "287082"


def test_verify_accepts_one_step_of_clock_drift_only():
    secret = totp.generate_secret()
    now = 1_800_000_000
    code = totp.code_at(secret, now)
    assert totp.verify(secret, code, now) == totp.time_step(now)
    assert totp.verify(secret, code, now + 30) == totp.time_step(now)
    assert totp.verify(secret, code, now - 30) == totp.time_step(now)
    assert totp.verify(secret, code, now + 90) is None


def test_verify_refuses_used_steps_and_bad_input():
    secret = totp.generate_secret()
    now = 1_800_000_000
    code = totp.code_at(secret, now)
    step = totp.verify(secret, code, now)
    assert totp.verify(secret, code, now, last_step=step) is None
    assert totp.verify(secret, code, now, last_step=step - 1) == step
    for bad in ("", "12345", "1234567", "12a456", None):
        assert totp.verify(secret, bad, now) is None


def test_secret_and_setup_key_format():
    secret = totp.generate_secret()
    assert len(secret) == 32 and secret.isalnum() and secret.upper() == secret
    assert totp.setup_key(secret).replace(" ", "") == secret
    assert totp.code_at(totp.setup_key(secret).lower(), 59) == totp.code_at(secret, 59)


def test_otpauth_link():
    link = urlparse(totp.otpauth_uri("ABCDEFGH", "google-oauth2|123"))
    assert link.scheme == "otpauth" and link.netloc == "totp"
    query = parse_qs(link.query)
    assert query["secret"] == ["ABCDEFGH"] and query["issuer"] == ["ZeroKey"]
    assert query["digits"] == ["6"] and query["period"] == ["30"]


def test_secret_is_stored_encrypted(monkeypatch):
    monkeypatch.setenv(totp.KEY_ENV, totp.new_encryption_key())
    secret = totp.generate_secret()
    token = totp.encrypt_secret(secret)
    assert secret not in token and totp.decrypt_secret(token) == secret
    monkeypatch.setenv(totp.KEY_ENV, totp.new_encryption_key())
    with pytest.raises(totp.TotpConfigError):
        totp.decrypt_secret(token)
    monkeypatch.delenv(totp.KEY_ENV)
    with pytest.raises(totp.TotpConfigError):
        totp.encrypt_secret(secret)
    monkeypatch.setenv(totp.KEY_ENV, "not-a-key")
    with pytest.raises(totp.TotpConfigError):
        totp.encrypt_secret(secret)


def test_store_marks_each_step_used_once(tmp_path, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'risk.db'}")
    store = DatabaseRiskStore()
    store.put_totp("auth0|u1", "encrypted")
    assert store.get_totp("auth0|u1") == {
        "secret_encrypted": "encrypted", "last_step": None,
        "failure_count": 0, "failure_window_start": None,
    }
    assert store.use_totp_step("auth0|u1", 100) is True
    assert store.use_totp_step("auth0|u1", 100) is False
    assert store.use_totp_step("auth0|u1", 99) is False
    assert store.use_totp_step("auth0|u1", 101) is True
    now = datetime(2026, 12, 3, 12, 0, tzinfo=timezone.utc)
    hour = timedelta(hours=1)
    assert store.add_totp_failure("auth0|u1", now, hour) == 1
    assert store.add_totp_failure("auth0|u1", now + timedelta(minutes=30), hour) == 2
    assert store.get_totp("auth0|u1")["failure_window_start"] == now
    assert store.add_totp_failure("auth0|u1", now + timedelta(minutes=61), hour) == 1
    store.put_totp("auth0|u1", "new")
    assert store.get_totp("auth0|u1")["last_step"] is None
    assert store.get_totp("auth0|u1")["failure_count"] == 0
    assert store.get_totp("auth0|nobody") is None


def test_enrol_script(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'risk.db'}")
    enroll_totp.main(["--new-key"])
    key = capsys.readouterr().out.splitlines()[0].removeprefix(f"{totp.KEY_ENV}=")
    monkeypatch.setenv(totp.KEY_ENV, key)

    enroll_totp.main(["--user", "google-oauth2|123"])
    out = capsys.readouterr().out
    shown = next(line for line in out.splitlines() if "Your key:" in line).split(":", 1)[1]
    secret = shown.replace(" ", "")
    stored = DatabaseRiskStore().get_totp("google-oauth2|123")
    assert totp.decrypt_secret(stored["secret_encrypted"]) == secret
    assert "otpauth://totp/" in out

    with pytest.raises(SystemExit):
        enroll_totp.main(["--user", "google-oauth2|123"])
    enroll_totp.main(["--user", "google-oauth2|123", "--replace"])
    assert DatabaseRiskStore().get_totp("google-oauth2|123")["secret_encrypted"] \
        != stored["secret_encrypted"]
    with pytest.raises(SystemExit):
        enroll_totp.main(["--user", "not-an-auth0-id"])
