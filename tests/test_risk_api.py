"""Risk endpoints on a SQLite database with a one-tree model."""

from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from fastapi import HTTPException

from src.api import routes
from src.api.routes import SessionReference, StepUpOutcome, TelemetryPayload
from src.data.risk_store import DatabaseRiskStore
from tests.test_risk_agent import KEYBOARD, tiny_model

USER = "auth0|u1"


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
    DatabaseRiskStore().put_model(tiny_model(USER))
    return url


def send(session_id, rate, count, start):
    return [routes.receive_telemetry(payload(session_id, rate, start + timedelta(seconds=15 * i)),
                                     user_id=USER) for i in range(count)]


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


def test_step_up_needs_a_new_sign_in(database):
    session_id = uuid4()
    send(session_id, 300, 6, datetime.now(timezone.utc))
    old_token = {"sub": USER, "iat": int((datetime.now(timezone.utc) - timedelta(hours=1)).timestamp())}
    with pytest.raises(HTTPException) as error:
        routes.risk_step_up(StepUpOutcome(session_id=session_id, passed=True), claims=old_token)
    assert error.value.status_code == 401
    new_token = {"sub": USER, "iat": int((datetime.now(timezone.utc) + timedelta(seconds=5)).timestamp())}
    with pytest.raises(HTTPException) as error:
        routes.risk_step_up(StepUpOutcome(session_id=session_id, passed=True), claims=new_token)
    assert error.value.status_code == 401
    new_token[routes.STEP_UP_MFA_CLAIM] = True
    result = routes.risk_step_up(StepUpOutcome(session_id=session_id, passed=True), claims=new_token)
    assert result["risk_state"] == "LOW"


def test_failed_step_up_and_honeypot_are_critical(database):
    session_id = uuid4()
    send(session_id, 300, 6, datetime.now(timezone.utc))
    result = routes.risk_step_up(StepUpOutcome(session_id=session_id, passed=False),
                                 claims={"sub": USER, "iat": 0})
    assert result["action"] == "SOFT_BLOCK"
    other = uuid4()
    send(other, 60, 5, datetime.now(timezone.utc))
    assert routes.risk_honeypot(SessionReference(session_id=other), user_id=USER)["risk_state"] \
        == "CRITICAL"
