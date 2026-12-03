"""Risk service: what the API calls for every telemetry window.

It cleans the window exactly like the training pipeline (``clean_keyboard`` /
``clean_mouse``), loads the user's exported models from a store, replays the
session state, asks the risk agent for a decision and stores the new state
and an event. The store is passed in, so this module has no database code
(``src/data/risk_store.py`` is the PostgreSQL / SQLite store, tests use a
dictionary store).
"""

from collections import deque
from datetime import datetime, timezone

from src.data_pipeline.prepare_training_windows import _number, clean_keyboard, clean_mouse
from src.risk.agent import RiskAgent, SessionState
from src.risk.forest_scorer import ForestScorer

_SCORER_CACHE = {}


def clean_window(keyboard_raw, mouse_raw):
    """Feature rows as the training pipeline builds them (None = no activity)."""
    keyboard, _ = clean_keyboard({k: _number(v) for k, v in (keyboard_raw or {}).items()})
    mouse, _ = clean_mouse({k: _number(v) for k, v in (mouse_raw or {}).items()})
    return keyboard, mouse


def state_to_dict(state, extra=None):
    return {
        "scores": {m: list(v) for m, v in state.scores.items()},
        "above_strict": state.above_strict,
        "above_very_high": state.above_very_high,
        "level": state.level,
        "step_up_pending": state.step_up_pending,
        "critical": state.critical,
        **(extra or {}),
    }


def state_from_dict(data):
    state = SessionState()
    if not data:
        return state
    state.scores = {m: deque(data.get("scores", {}).get(m, [])) for m in ("keyboard", "mouse")}
    state.above_strict = int(data.get("above_strict", 0))
    state.above_very_high = int(data.get("above_very_high", 0))
    state.level = data.get("level", "LOW")
    state.step_up_pending = bool(data.get("step_up_pending", False))
    state.critical = bool(data.get("critical", False))
    return state


def _iso(moment):
    return moment.astimezone(timezone.utc).isoformat()


class RiskService:
    def __init__(self, store):
        self.store = store

    def scorers(self, user_id):
        """{modality: ForestScorer} for the user, or {} when not enrolled."""
        scorers = {}
        for modality, version in self.store.get_model_versions(user_id).items():
            key = (user_id, modality, version)
            if key not in _SCORER_CACHE:
                # Model JSON is about 1 MB, so it is only read when it changed.
                _SCORER_CACHE[key] = ForestScorer(self.store.get_model(user_id, modality))
            scorers[modality] = _SCORER_CACHE[key]
        return scorers

    def _load(self, session_id):
        data = self.store.load_session(session_id) or {}
        return state_from_dict(data), data

    def _save(self, user_id, session_id, state, data, now, result, event=True):
        extra = {k: data[k] for k in ("step_up_requested_at", "user_id") if data.get(k)}
        extra.setdefault("user_id", user_id)
        if state.step_up_pending and not extra.get("step_up_requested_at"):
            extra["step_up_requested_at"] = _iso(now)
        if not state.step_up_pending:
            extra.pop("step_up_requested_at", None)
        self.store.save_session(session_id, user_id, state_to_dict(state, extra),
                                state.level, now)
        if event:
            self.store.add_event(session_id, user_id, now, result)
        result["step_up_requested_at"] = extra.get("step_up_requested_at")
        return result

    def process_window(self, user_id, session_id, keyboard_raw, mouse_raw, now=None):
        """Score one telemetry window; returns the decision dict or None if not enrolled."""
        now = now or datetime.now(timezone.utc)
        scorers = self.scorers(user_id)
        if not scorers:
            return None
        keyboard, mouse = clean_window(keyboard_raw, mouse_raw)
        state, data = self._load(session_id)
        result = RiskAgent(scorers).update(state, keyboard, mouse)
        return self._save(user_id, session_id, state, data, now, result,
                          event=result["decision_score"] is not None
                          or result["risk_state"] != data.get("level", "LOW"))

    def step_up(self, user_id, session_id, passed, token_issued_at=None, mfa=False,
                require_mfa=True, now=None):
        """Record a step-up outcome.

        A pass only counts when the access token was issued after the step-up
        was requested (the user signed in again) and, with ``require_mfa``,
        the sign-in included the one-time code. A sign-in by a different
        account than the session owner counts as a failed step-up.
        """
        now = now or datetime.now(timezone.utc)
        state, data = self._load(session_id)
        owner = data.get("user_id", user_id)
        if passed and owner != user_id:
            passed = False
        requested = data.get("step_up_requested_at")
        if passed:
            if not state.step_up_pending or requested is None:
                raise ValueError("no step-up is pending for this session")
            if token_issued_at is None or token_issued_at < datetime.fromisoformat(requested):
                raise PermissionError("sign in again to complete the step-up")
            if require_mfa and not mfa:
                raise PermissionError("the step-up sign-in needs the one-time code (MFA)")
        result = RiskAgent(self.scorers(owner)).step_up_result(state, passed)
        if owner != user_id:
            result["note"] = "step-up signed in with a different account"
        return self._save(owner, session_id, state, data, now, result)

    def honeypot(self, user_id, session_id, now=None):
        now = now or datetime.now(timezone.utc)
        state, data = self._load(session_id)
        result = RiskAgent(self.scorers(user_id)).honeypot_touched(state)
        return self._save(user_id, session_id, state, data, now, result)

    def current(self, session_id):
        data = self.store.load_session(session_id)
        if not data:
            return None
        return {"risk_state": data.get("level", "LOW"),
                "step_up_pending": data.get("step_up_pending", False),
                "step_up_requested_at": data.get("step_up_requested_at")}
