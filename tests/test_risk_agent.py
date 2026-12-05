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

from src.risk import totp  # noqa: E402
from src.risk.service import (  # noqa: E402
    ACCOUNT_FAILURE_LIMIT, FAILURE_WINDOW, MAX_CODE_ATTEMPTS, NotEnrolledError, RiskService,
    TooManyCodesError,
)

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
        self.totp = {}
        self.locks = {}

    def get_totp(self, user_id):
        return dict(self.totp[user_id]) if user_id in self.totp else None

    def put_totp(self, user_id, secret_encrypted):
        self.totp[user_id] = {"secret_encrypted": secret_encrypted, "last_step": None,
                              "failure_count": 0, "failure_window_start": None}

    def lock_account(self, user_id, now, reason=None, session_id=None):
        self.locks.setdefault(user_id, {"user_id": user_id, "locked_at": now.isoformat(),
                                        "reason": reason, "session_id": session_id})

    def get_account_lock(self, user_id):
        return self.locks.get(user_id)

    def unlock_account(self, user_id):
        return self.locks.pop(user_id, None) is not None

    def add_totp_failure(self, user_id, now, window):
        row = self.totp[user_id]
        start = row["failure_window_start"]
        if start is None or now - start >= window:
            row["failure_window_start"], row["failure_count"] = now, 1
        else:
            row["failure_count"] += 1
        return row["failure_count"]

    def use_totp_step(self, user_id, step):
        last = self.totp[user_id]["last_step"]
        if last is not None and step <= last:
            return False
        self.totp[user_id]["last_step"] = step
        return True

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


KEY = totp.new_encryption_key()
SECRET = totp.generate_secret()


@pytest.fixture
def enrolled(monkeypatch):
    monkeypatch.setenv(totp.KEY_ENV, KEY)
    store = DictStore([tiny_model()])
    store.put_totp("auth0|u1", totp.encrypt_secret(SECRET))
    return store


def _code(moment):
    return totp.code_at(SECRET, moment.timestamp())


def test_service_keeps_state_between_requests_and_steps_up(enrolled):
    service = RiskService(enrolled)
    results = _windows(service, 60, 5)
    assert results[-1]["risk_state"] == "LOW" and results[-1]["confidence_genuine"] == 1.0
    results = _windows(service, 300, 6, START + timedelta(minutes=5))
    assert results[-1]["action"] in ("STEP_UP", "LOSS_OF_PRIVILEGES")
    now = START + timedelta(minutes=7)
    passed = service.step_up("auth0|u1", "s1", _code(now), now=now)
    assert passed["risk_state"] == "LOW" and passed["code_accepted"] is True
    assert "step_up_failures" not in enrolled.sessions["s1"]
    with pytest.raises(ValueError):
        service.step_up("auth0|u1", "s1", _code(now), now=now)


def test_a_code_works_only_once(enrolled):
    service = RiskService(enrolled)
    now = START + timedelta(minutes=2)
    _windows(service, 300, 6)
    assert service.step_up("auth0|u1", "s1", _code(now), now=now)["risk_state"] == "LOW"
    _windows(service, 300, 6, START + timedelta(minutes=3), session="s2")
    reused = service.step_up("auth0|u1", "s2", _code(now), now=now)
    assert reused["risk_state"] == "HIGH" or reused["risk_state"] == "VERY_HIGH"
    assert reused["code_accepted"] is False and reused["note"] == "wrong one-time code"


def test_wrong_codes_then_lockout_is_critical(enrolled):
    service = RiskService(enrolled)
    now = START + timedelta(minutes=2)
    _windows(service, 300, 6)
    wrong = "000000" if _code(now) != "000000" else "111111"
    for attempt in range(1, MAX_CODE_ATTEMPTS):
        result = service.step_up("auth0|u1", "s1", wrong, now=now)
        assert result["action"] in ("STEP_UP", "LOSS_OF_PRIVILEGES")
        # Only "wrong", no count; a warning before the last allowed try.
        assert "attempts_left" not in result and result["note"] == "wrong one-time code"
        assert result["last_try"] is (attempt == MAX_CODE_ATTEMPTS - 1)
    result = service.step_up("auth0|u1", "s1", wrong, now=now)
    assert result["risk_state"] == "CRITICAL" and result["action"] == "SOFT_BLOCK"
    assert enrolled.events[-1]["note"] == f"{MAX_CODE_ATTEMPTS} wrong one-time codes"
    with pytest.raises(ValueError):
        service.step_up("auth0|u1", "s1", _code(now), now=now)


def test_step_up_by_another_account_is_critical(enrolled):
    service = RiskService(enrolled)
    _windows(service, 300, 6)
    now = START + timedelta(minutes=2)
    result = service.step_up("auth0|other", "s1", _code(now), now=now)
    assert result["risk_state"] == "CRITICAL"
    assert enrolled.sessions["s1"]["user_id"] == "auth0|u1"


def test_cancelled_step_up_is_critical(enrolled):
    service = RiskService(enrolled)
    _windows(service, 300, 6)
    result = service.step_up("auth0|u1", "s1", None)
    assert result["risk_state"] == "CRITICAL" and result["action"] == "SOFT_BLOCK"
    assert result["note"] == "step-up cancelled"
    assert _windows(service, 60, 1)[0]["risk_state"] == "CRITICAL"


def test_step_up_needs_an_enrolled_authenticator(monkeypatch):
    monkeypatch.setenv(totp.KEY_ENV, KEY)
    service = RiskService(DictStore([tiny_model()]))
    _windows(service, 300, 6)
    with pytest.raises(NotEnrolledError):
        service.step_up("auth0|u1", "s1", "123456")
    with pytest.raises(ValueError):
        RiskService(DictStore([tiny_model()])).step_up("auth0|u1", "s9", "123456")


def _wrong(moment):
    return "000000" if _code(moment) != "000000" else "111111"


def test_account_limit_across_sessions_locks_the_step_up(enrolled):
    service = RiskService(enrolled)
    now = START + timedelta(minutes=2)
    sessions = 0
    failures = 0
    while failures < ACCOUNT_FAILURE_LIMIT:
        # A new session gives new per-session tries, but the account count goes on.
        sessions += 1
        _windows(service, 300, 6, session=f"a{sessions}")
        for _ in range(min(MAX_CODE_ATTEMPTS - 1, ACCOUNT_FAILURE_LIMIT - failures)):
            result = service.step_up("auth0|u1", f"a{sessions}", _wrong(now), now=now)
            failures += 1
    assert result["risk_state"] == "CRITICAL"
    assert result["note"] == "too many wrong codes for this account"
    # Locked for the window: even the right code ends the next session.
    _windows(service, 300, 6, session="locked")
    locked = service.step_up("auth0|u1", "locked", _code(now), now=now)
    assert locked["risk_state"] == "CRITICAL" and "locked" in locked["note"]
    # After the window the real user can verify again.
    later = now + FAILURE_WINDOW + timedelta(minutes=1)
    _windows(service, 300, 6, START + timedelta(hours=2), session="later")
    assert service.step_up("auth0|u1", "later", _code(later), now=later)["risk_state"] == "LOW"


def test_last_try_warning_also_comes_from_the_account_limit(enrolled):
    service = RiskService(enrolled)
    now = START + timedelta(minutes=2)
    enrolled.totp["auth0|u1"].update(failure_count=ACCOUNT_FAILURE_LIMIT - 2,
                                     failure_window_start=now)
    _windows(service, 300, 6)
    assert service.step_up("auth0|u1", "s1", _wrong(now), now=now)["last_try"] is True
    assert service.step_up("auth0|u1", "s1", _wrong(now), now=now)["risk_state"] == "CRITICAL"


def test_critical_session_locks_the_account(enrolled):
    service = RiskService(enrolled)
    _windows(service, 60, 5)
    assert enrolled.get_account_lock("auth0|u1") is None
    _windows(service, 300, 6, START + timedelta(minutes=2))
    service.step_up("auth0|u1", "s1", None)  # cancel -> CRITICAL
    lock = enrolled.get_account_lock("auth0|u1")
    assert lock["reason"] == "step-up cancelled" and lock["session_id"] == "s1"
    # Further windows of the ended session do not create a second lock row.
    _windows(service, 60, 2, START + timedelta(minutes=5))
    assert len(enrolled.locks) == 1


def test_unlock_needs_the_authenticator_code(enrolled):
    service = RiskService(enrolled)
    now = START + timedelta(minutes=3)
    assert service.unlock_with_code("auth0|u1", _code(now), now=now) == {
        "locked": False, "unlocked": False}
    _windows(service, 300, 6)
    service.step_up("auth0|u1", "s1", None)
    wrong = service.unlock_with_code("auth0|u1", _wrong(now), now=now)
    assert wrong["locked"] is True and wrong["code_accepted"] is False
    assert enrolled.events[-1]["note"] == "wrong one-time code (unlock)"
    right = service.unlock_with_code("auth0|u1", _code(now), now=now)
    assert right == {"locked": False, "unlocked": True}
    assert enrolled.get_account_lock("auth0|u1") is None
    assert enrolled.events[-1]["action"] == "ACCOUNT_UNLOCKED"


def test_unlock_respects_the_account_limit(enrolled):
    service = RiskService(enrolled)
    now = START + timedelta(minutes=3)
    _windows(service, 300, 6)
    service.step_up("auth0|u1", "s1", None)
    for attempt in range(1, ACCOUNT_FAILURE_LIMIT):
        result = service.unlock_with_code("auth0|u1", _wrong(now), now=now)
        assert result["last_try"] is (attempt == ACCOUNT_FAILURE_LIMIT - 1)
    service.unlock_with_code("auth0|u1", _wrong(now), now=now)
    with pytest.raises(TooManyCodesError):
        service.unlock_with_code("auth0|u1", _code(now), now=now)
    later = now + FAILURE_WINDOW + timedelta(minutes=1)
    assert service.unlock_with_code("auth0|u1", _code(later), now=later)["unlocked"] is True


def test_unlock_without_an_authenticator(monkeypatch):
    monkeypatch.setenv(totp.KEY_ENV, KEY)
    store = DictStore([tiny_model()])
    store.lock_account("auth0|u1", START)
    with pytest.raises(NotEnrolledError):
        RiskService(store).unlock_with_code("auth0|u1", "123456")
