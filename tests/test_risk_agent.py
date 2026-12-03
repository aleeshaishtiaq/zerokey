from src.risk.agent import RiskAgent, SessionState


class FixedScorer:
    """Scorer stub that returns the window's 'score' value."""

    def __init__(self, calibration_eer=0.1):
        self.thresholds = {"t_eer": 0.5, "t_strict": 0.7, "t_very_high": 0.8}
        self.decision_windows = 4
        self.calibration_eer = calibration_eer

    def usable(self, features):
        return True

    def score(self, features):
        return features["score"]


def _run(agent, state, scores):
    return [agent.update(state, {"score": s}) for s in scores]


def test_genuine_stays_low_and_impostor_escalates():
    agent = RiskAgent({"keyboard": FixedScorer()})
    state = SessionState()
    results = _run(agent, state, [0.2] * 8)
    assert results[2]["decision_score"] is None
    assert {r["risk_state"] for r in results[3:]} == {"LOW"}
    results = _run(agent, state, [0.9] * 8)
    states = [r["risk_state"] for r in results]
    assert "HIGH" in states and states[-1] == "VERY_HIGH"
    assert results[-1]["action"] == "LOSS_OF_PRIVILEGES"


def test_step_up_outcomes():
    agent = RiskAgent({"keyboard": FixedScorer()})
    state = SessionState()
    _run(agent, state, [0.75] * 6)
    assert state.level == "HIGH" and state.step_up_pending
    assert agent.step_up_result(state, True)["risk_state"] == "LOW"
    _run(agent, state, [0.75] * 6)
    result = agent.step_up_result(state, False)
    assert result["risk_state"] == "CRITICAL" and result["action"] == "SOFT_BLOCK"
    assert agent.update(state, {"score": 0.1})["risk_state"] == "CRITICAL"


def test_unreliable_model_is_skipped():
    agent = RiskAgent({"mouse": FixedScorer(calibration_eer=0.45)})
    result = agent.update(SessionState(), None, {"score": 0.9})
    assert result["decision_score"] is None and result["risk_state"] == "LOW"


# --------------------------------------------------------------------------
# RiskService with an in-memory store and a one-tree model
# --------------------------------------------------------------------------
from datetime import datetime, timedelta, timezone  # noqa: E402

import pytest  # noqa: E402

from src.risk.service import RiskService  # noqa: E402

KEYBOARD = {
    "dwell_time_ms_mean": 100.0, "dwell_time_ms_stddev": 20.0, "pp_latency_ms_mean": 200.0,
    "pp_latency_ms_stddev": 40.0, "rp_latency_ms_mean": 100.0, "rp_latency_ms_stddev": 30.0,
    "typing_rate_keystrokes_per_minute": 60.0, "pause_count": 1,
    "pause_duration_ms_mean": 900.0, "inter_key_interval_ms_stddev": 50.0,
    "rollover_ratio": 0.1,
}
START = datetime(2026, 12, 3, 10, 0, tzinfo=timezone.utc)


def tiny_model(user_id="auth0|u1"):
    """Typing rate <= 100 looks like the user, faster typing does not."""
    return {
        "user_id": user_id, "modality": "keyboard", "features": ["typing_rate_keystrokes_per_minute"],
        "scaler_mean": [0.0], "scaler_scale": [1.0], "decision_windows": 4, "min_strokes": 0,
        "calibration_eer": 0.1,
        "thresholds": {"t_eer": 0.5, "t_strict": 0.7, "t_very_high": 0.8},
        "trees": [{"feature": [0, -2, -2], "threshold": [100.0, -2.0, -2.0],
                   "left": [1, -1, -1], "right": [2, -1, -1], "genuine": [0.5, 1.0, 0.0]}],
    }


class DictStore:
    def __init__(self, models):
        self.models, self.sessions, self.events = models, {}, []

    def get_model_versions(self, user_id):
        return {m["modality"]: "v1" for m in self.models if m["user_id"] == user_id}

    def get_model(self, user_id, modality):
        return next(m for m in self.models if m["user_id"] == user_id and m["modality"] == modality)

    def load_session(self, session_id):
        return self.sessions.get(session_id)

    def save_session(self, session_id, user_id, state, level, now):
        self.sessions[session_id] = dict(state)

    def add_event(self, session_id, user_id, now, result):
        self.events.append(result)


def _windows(service, rate, count, start=START, session="s1"):
    out = []
    for i in range(count):
        out.append(service.process_window(
            "auth0|u1", session, dict(KEYBOARD, typing_rate_keystrokes_per_minute=rate), {},
            start + timedelta(seconds=15 * i)))
    return out


def test_service_not_enrolled_returns_none():
    service = RiskService(DictStore([]))
    assert service.process_window("auth0|u1", "s1", KEYBOARD, {}) is None


def test_service_keeps_state_between_requests_and_steps_up():
    store = DictStore([tiny_model()])
    service = RiskService(store)
    results = _windows(service, 60, 5)
    assert results[-1]["risk_state"] == "LOW" and results[-1]["confidence_genuine"] == 1.0
    results = _windows(service, 300, 6, START + timedelta(minutes=5))
    assert results[-1]["action"] in ("STEP_UP", "LOSS_OF_PRIVILEGES")
    requested = datetime.fromisoformat(store.sessions["s1"]["step_up_requested_at"])
    with pytest.raises(PermissionError):
        service.step_up("auth0|u1", "s1", True, requested - timedelta(minutes=1), mfa=True)
    with pytest.raises(PermissionError):
        service.step_up("auth0|u1", "s1", True, requested + timedelta(seconds=30), mfa=False)
    passed = service.step_up("auth0|u1", "s1", True, requested + timedelta(seconds=30), mfa=True)
    assert passed["risk_state"] == "LOW"
    with pytest.raises(ValueError):
        service.step_up("auth0|u1", "s1", True, requested + timedelta(minutes=1), mfa=True)


def test_step_up_by_another_account_is_critical():
    store = DictStore([tiny_model()])
    service = RiskService(store)
    _windows(service, 300, 6)
    requested = datetime.fromisoformat(store.sessions["s1"]["step_up_requested_at"])
    result = service.step_up("auth0|other", "s1", True, requested + timedelta(seconds=30),
                             mfa=True)
    assert result["risk_state"] == "CRITICAL"
    assert store.sessions["s1"]["user_id"] == "auth0|u1"


def test_service_failed_step_up_is_critical():
    store = DictStore([tiny_model()])
    service = RiskService(store)
    _windows(service, 300, 6)
    result = service.step_up("auth0|u1", "s1", False)
    assert result["risk_state"] == "CRITICAL" and result["action"] == "SOFT_BLOCK"
    assert _windows(service, 60, 1)[0]["risk_state"] == "CRITICAL"
