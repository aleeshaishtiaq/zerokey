"""Risk service: what the API calls for every telemetry window.

It cleans the window exactly like the training pipeline (``clean_keyboard`` /
``clean_mouse``), loads the user's exported models from a store, replays the
session state, asks the risk agent for a decision and stores the new state
and an event. The store is passed in, so this module has no database code
(``src/data/risk_store.py`` is the PostgreSQL / SQLite store, tests use a
dictionary store).
"""

from collections import deque
from datetime import datetime, timedelta, timezone

from src.data_pipeline.prepare_training_windows import _number, clean_keyboard, clean_mouse
from src.risk.agent import RiskAgent, SessionState
from src.risk.forest_scorer import ForestScorer
from src.risk.totp import decrypt_secret, verify

_SCORER_CACHE = {}
# Wrong one-time codes allowed per step-up before the session becomes CRITICAL.
MAX_CODE_ATTEMPTS = 5
# Wrong codes allowed per account across all its sessions in FAILURE_WINDOW.
# Stops an attacker from opening new sessions to get new tries: after the
# limit every step-up of the account fails (CRITICAL) until the window ends.
ACCOUNT_FAILURE_LIMIT = 10
FAILURE_WINDOW = timedelta(hours=1)


class NotEnrolledError(LookupError):
    """The session owner has no authenticator (TOTP) set up yet."""


class TooManyCodesError(PermissionError):
    """The account reached ACCOUNT_FAILURE_LIMIT wrong codes in FAILURE_WINDOW."""


def _account_locked(enrolment, now):
    start = enrolment.get("failure_window_start")
    return (start is not None and now - start < FAILURE_WINDOW
            and enrolment.get("failure_count", 0) >= ACCOUNT_FAILURE_LIMIT)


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
        # A session that becomes CRITICAL locks the whole account: a reload, a
        # new tab or a silent sign-in must not give a fresh, LOW session.
        if state.critical and not data.get("critical"):
            lock = getattr(self.store, "lock_account", None)
            if lock is not None:
                lock(user_id, now, result.get("note") or result.get("action"), session_id)
        extra = {k: data[k] for k in ("step_up_requested_at", "user_id", "step_up_failures")
                 if data.get(k)}
        extra.setdefault("user_id", user_id)
        if state.step_up_pending and not extra.get("step_up_requested_at"):
            extra["step_up_requested_at"] = _iso(now)
        if not state.step_up_pending:
            extra.pop("step_up_requested_at", None)
            extra.pop("step_up_failures", None)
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

    def restore(self, session_id, actor, owner=None, reason=None, now=None):
        """Unfreeze a session from the dashboard (step-up, removed privileges or ended).

        The risk engine starts scoring the session again from LOW. Freezing is
        only done by the risk engine itself, never by the dashboard.
        """
        now = now or datetime.now(timezone.utc)
        state, data = self._load(session_id)
        owner = data.get("user_id") or owner
        if not owner:
            raise LookupError("this session is not known yet")
        if state.level in ("LOW", "MEDIUM") and not (state.critical or state.step_up_pending):
            raise ValueError("this session is not frozen")
        state.scores = {"keyboard": deque(), "mouse": deque()}
        state.above_strict = state.above_very_high = 0
        state.step_up_pending = False
        state.critical = False
        state.level = "LOW"
        data.pop("step_up_requested_at", None)
        data.pop("step_up_failures", None)
        note = "session restored by an administrator" + (f": {reason}" if reason else "")
        result = RiskAgent._result(state, None, None, None, 0, note)
        result["actor"] = actor
        return self._save(owner, session_id, state, data, now, result)

    def step_up(self, user_id, session_id, code=None, now=None):
        """Check the one-time code (TOTP) of a step-up.

        ``code=None`` means the user cancelled: the session becomes CRITICAL.
        The right code of the session owner sets the session back to LOW; each
        code works only once. A wrong code keeps the session HIGH and counts;
        after ``MAX_CODE_ATTEMPTS`` wrong codes in the session, or
        ``ACCOUNT_FAILURE_LIMIT`` for the account within ``FAILURE_WINDOW``,
        the session becomes CRITICAL. A request from a different account than
        the session owner counts as a failed step-up.
        """
        now = now or datetime.now(timezone.utc)
        state, data = self._load(session_id)
        owner = data.get("user_id", user_id)
        agent = RiskAgent(self.scorers(owner))
        if owner != user_id:
            result = agent.step_up_result(state, False)
            result["note"] = "step-up by a different account"
            return self._save(owner, session_id, state, data, now, result)
        if state.critical:
            raise ValueError("this session has already ended")
        if not state.step_up_pending:
            raise ValueError("no step-up is pending for this session")
        if code is None:
            result = agent.step_up_result(state, False)
            result["note"] = "step-up cancelled"
            return self._save(owner, session_id, state, data, now, result)

        enrolment = self.store.get_totp(owner)
        if enrolment is None:
            raise NotEnrolledError("no authenticator is set up for this account "
                                   "(run python -m src.risk.enroll_totp)")
        if _account_locked(enrolment, now):
            result = agent.step_up_result(state, False)
            result["note"] = "step-up locked: too many wrong codes for this account"
            return self._save(owner, session_id, state, data, now, result)
        step = verify(decrypt_secret(enrolment["secret_encrypted"]), code, now.timestamp(),
                      enrolment.get("last_step"))
        if step is not None and self.store.use_totp_step(owner, step):
            result = agent.step_up_result(state, True)
            result["code_accepted"] = True
            return self._save(owner, session_id, state, data, now, result)

        # Wrong (or reused) code. The reply says only "wrong" and, before the
        # last allowed try, that the next wrong code ends the session; it does
        # not give the number of tries left.
        account_failures = self.store.add_totp_failure(owner, now, FAILURE_WINDOW)
        failures = int(data.get("step_up_failures", 0)) + 1
        if failures >= MAX_CODE_ATTEMPTS or account_failures >= ACCOUNT_FAILURE_LIMIT:
            result = agent.step_up_result(state, False)
            result["note"] = ("too many wrong codes for this account"
                              if account_failures >= ACCOUNT_FAILURE_LIMIT
                              else f"{MAX_CODE_ATTEMPTS} wrong one-time codes")
        else:
            data["step_up_failures"] = failures
            result = RiskAgent._result(state, None, None, None, 0, "wrong one-time code")
            result["last_try"] = (failures == MAX_CODE_ATTEMPTS - 1
                                  or account_failures == ACCOUNT_FAILURE_LIMIT - 1)
        result["code_accepted"] = False
        return self._save(owner, session_id, state, data, now, result)

    def unlock_with_code(self, user_id, code, now=None):
        """Unlock a locked account with the member's authenticator code.

        Same check as the step-up (each code once, ``ACCOUNT_FAILURE_LIMIT``
        wrong codes per ``FAILURE_WINDOW``), so an attacker without the
        member's phone cannot unlock it. Returns ``{"locked": bool, ...}``.
        """
        now = now or datetime.now(timezone.utc)
        lock = self.store.get_account_lock(user_id)
        if lock is None:
            return {"locked": False, "unlocked": False}
        enrolment = self.store.get_totp(user_id)
        if enrolment is None:
            raise NotEnrolledError("no authenticator is set up for this account; "
                                   "ask an administrator to unlock it")
        if _account_locked(enrolment, now):
            raise TooManyCodesError("too many wrong codes for this account; try again later "
                                    "or ask an administrator")
        step = verify(decrypt_secret(enrolment["secret_encrypted"]), code, now.timestamp(),
                      enrolment.get("last_step"))
        if step is not None and self.store.use_totp_step(user_id, step):
            self.store.unlock_account(user_id)
            self._lock_event(lock, user_id, now, "ACCOUNT_UNLOCKED",
                             "account unlocked with the authenticator code")
            return {"locked": False, "unlocked": True}
        failures = self.store.add_totp_failure(user_id, now, FAILURE_WINDOW)
        self._lock_event(lock, user_id, now, "SOFT_BLOCK", "wrong one-time code (unlock)")
        return {"locked": True, "unlocked": False, "code_accepted": False,
                "last_try": failures == ACCOUNT_FAILURE_LIMIT - 1}

    def _lock_event(self, lock, user_id, now, action, note):
        if lock.get("session_id"):
            self.store.add_event(lock["session_id"], user_id, now,
                                 {"risk_state": "CRITICAL", "action": action, "note": note})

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
