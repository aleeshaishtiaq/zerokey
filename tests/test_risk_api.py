"""Risk endpoints on a SQLite database with a one-tree model."""

from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from src.api import routes
from src.api.routes import SessionReference, StepUpCode, TelemetryPayload
from src.data.risk_store import DatabaseRiskStore
from src.risk import totp
from tests.test_risk_agent import KEYBOARD, tiny_model

USER = "auth0|u1"
KEY = totp.new_encryption_key()
SECRET = totp.generate_secret()


def payload(session_id, rate, when):
    return TelemetryPayload.model_validate({
        "collection_version": 2,
        "device_id": "a" * 64,
        "session_id": str(session_id),
        "timestamp": when.isoformat(),
        "mouse_features": {
            "path_length_px": 0, "displacement_px": 0,
            "average_velocity_px_per_second": 0, "direction_changes_per_second": 0,
        },
        "keyboard_features": dict(KEYBOARD, typing_rate_keystrokes_per_minute=rate),
    })


@pytest.fixture
def database(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'telemetry.db'}"
    monkeypatch.setenv("DATABASE_URL", url)
    monkeypatch.setenv(totp.KEY_ENV, KEY)
    store = DatabaseRiskStore()
    store.put_model(tiny_model(USER))
    store.put_totp(USER, totp.encrypt_secret(SECRET))
    return url


def send(session_id, rate, count, start, user=USER):
    return [routes.receive_telemetry(payload(session_id, rate, start + timedelta(seconds=15 * i)),
                                     user_id=user) for i in range(count)]


def test_user_without_models_gets_no_risk(database):
    response = routes.receive_telemetry(payload(uuid4(), 60, datetime.now(timezone.utc)),
                                        user_id="auth0|other")
    assert response == {"status": "accepted"}


def test_telemetry_returns_risk_and_events_are_listed(database):
    session_id = uuid4()
    start = datetime.now(timezone.utc)
    responses = send(session_id, 60, 5, start)
    assert responses[0]["risk"]["note"] == "collecting the first minute"
    assert responses[-1]["risk"]["risk_state"] == "LOW"
    responses = send(session_id, 300, 6, start + timedelta(minutes=2))
    assert responses[-1]["risk"]["action"] in ("STEP_UP", "LOSS_OF_PRIVILEGES")
    current = routes.risk_session(session_id, _=USER)
    assert current["step_up_pending"] is True
    sessions = routes.risk_sessions(limit=5, _=USER)
    assert sessions[0]["session_id"] == str(session_id)
    events = routes.risk_events(session_id=session_id, limit=50, _=USER)
    assert len(events) >= 8 and events[0]["risk_state"] in ("HIGH", "VERY_HIGH")


def step_up(session_id, code, user=USER):
    return routes.risk_step_up(StepUpCode(session_id=session_id, code=code), user_id=user)


def test_step_up_with_the_authenticator_code(database):
    session_id = uuid4()
    send(session_id, 300, 6, datetime.now(timezone.utc))
    code = totp.code_at(SECRET, datetime.now(timezone.utc).timestamp())
    wrong = "000000" if code != "000000" else "111111"
    result = step_up(session_id, wrong)
    assert result["code_accepted"] is False and result["last_try"] is False
    assert "attempts_left" not in result
    assert result["action"] in ("STEP_UP", "LOSS_OF_PRIVILEGES")
    result = step_up(session_id, code)
    assert result["risk_state"] == "LOW" and result["code_accepted"] is True
    assert routes.risk_session(session_id, _=USER)["step_up_pending"] is False
    # Used once: the same code does not pass a second step-up.
    other = uuid4()
    send(other, 300, 6, datetime.now(timezone.utc))
    assert step_up(other, code)["code_accepted"] is False


def test_step_up_code_must_be_six_digits():
    with pytest.raises(ValidationError):
        StepUpCode(session_id=uuid4(), code="12345")
    with pytest.raises(ValidationError):
        StepUpCode(session_id=uuid4(), code="abcdef")
    assert StepUpCode(session_id=uuid4()).code is None


def test_step_up_errors(database, monkeypatch):
    session_id = uuid4()
    with pytest.raises(HTTPException) as error:
        step_up(session_id, "123456")
    assert error.value.status_code == 409  # nothing pending
    DatabaseRiskStore().put_model(tiny_model("auth0|u2"))
    send(session_id, 300, 6, datetime.now(timezone.utc), user="auth0|u2")
    with pytest.raises(HTTPException) as error:
        step_up(session_id, "123456", user="auth0|u2")
    assert error.value.status_code == 409 and "authenticator" in error.value.detail
    monkeypatch.setenv(totp.KEY_ENV, totp.new_encryption_key())
    other = uuid4()
    send(other, 300, 6, datetime.now(timezone.utc))
    with pytest.raises(HTTPException) as error:
        step_up(other, "123456")
    assert error.value.status_code == 503  # key changed: secret cannot be read


def test_failed_step_up_and_honeypot_are_critical(database):
    session_id = uuid4()
    send(session_id, 300, 6, datetime.now(timezone.utc))
    result = step_up(session_id, None)
    assert result["action"] == "SOFT_BLOCK" and result["note"] == "step-up cancelled"
    other = uuid4()
    send(other, 60, 5, datetime.now(timezone.utc))
    assert routes.risk_honeypot(SessionReference(session_id=other), user_id=USER)["risk_state"] \
        == "CRITICAL"
