"""Risk agent: turns window scores into a risk state and a protection action.

Flow (see the report: AI model score -> Risk State Mapper -> response):

1. Every 15-second window is scored by the user's keyboard model when it has
   typing, otherwise by the mouse model when it has enough strokes, otherwise
   it is skipped (no evidence).
2. Decision score = mean of the last ``decision_windows`` (4 = one minute)
   scores of that modality in the session. Higher = less like the user.
3. The user's own thresholds (calibrated on validation data) map the
   decision to a state; repeated bad decisions escalate:

   =========  =============================================  ==================
   State      Condition                                      Action
   =========  =============================================  ==================
   LOW        score <= t_eer                                 CONTINUE
   MEDIUM     score > t_eer, or one decision > t_strict      MONITOR
   HIGH       ``high_after`` decisions in a row > t_strict   STEP_UP
   VERY_HIGH  ``very_high_after`` in a row > t_very_high     LOSS_OF_PRIVILEGES
   CRITICAL   step-up failed (or a honeypot was touched)     SOFT_BLOCK
   =========  =============================================  ==================

   A passed step-up resets the session to LOW and clears its history.
   CRITICAL stays until the session ends (Shadow Environment comes in FYP-2;
   until then CRITICAL soft-blocks and terminates the session).

   A model whose calibration (validation) EER is above ``max_model_eer`` is
   not trusted to raise the risk (today: L03's mouse model, 48 training
   windows); its windows are skipped.

4. Confidence = how much the last minute looks like the user (1 - decision
   score, from the Random Forest vote), shown with how many windows it used.
"""

from collections import deque
from dataclasses import dataclass, field
from statistics import median

LEVELS = ("LOW", "MEDIUM", "HIGH", "VERY_HIGH", "CRITICAL")
ACTIONS = {
    "LOW": "CONTINUE",
    "MEDIUM": "MONITOR",
    "HIGH": "STEP_UP",
    "VERY_HIGH": "LOSS_OF_PRIVILEGES",
    "CRITICAL": "SOFT_BLOCK",
}


@dataclass
class SessionState:
    scores: dict = field(default_factory=lambda: {"keyboard": deque(), "mouse": deque()})
    above_strict: int = 0
    above_very_high: int = 0
    level: str = "LOW"
    step_up_pending: bool = False
    critical: bool = False


class RiskAgent:
    def __init__(self, scorers, high_after=2, very_high_after=3, max_model_eer=0.35):
        """``scorers``: {"keyboard": ForestScorer, "mouse": ForestScorer} of one user."""
        self.scorers = {
            modality: scorer for modality, scorer in scorers.items()
            if scorer.calibration_eer is None or scorer.calibration_eer <= max_model_eer
        }
        self.high_after = high_after
        self.very_high_after = very_high_after

    def pick(self, keyboard_features, mouse_features):
        kb = self.scorers.get("keyboard")
        if kb is not None and keyboard_features and kb.usable(keyboard_features):
            return "keyboard", keyboard_features
        ms = self.scorers.get("mouse")
        if ms is not None and mouse_features and ms.usable(mouse_features):
            return "mouse", mouse_features
        return None, None

    def update(self, state, keyboard_features=None, mouse_features=None):
        """Add one window; returns the decision as a dict."""
        if state.critical:
            return self._result(state, None, None, None, 0, "session is soft-blocked")
        modality, features = self.pick(keyboard_features, mouse_features)
        if modality is None:
            return self._result(state, None, None, None, 0, "no typing or mouse activity")
        scorer = self.scorers[modality]
        window_score = scorer.score(features)
        history = state.scores[modality]
        history.append(window_score)
        while len(history) > scorer.decision_windows:
            history.popleft()
        if len(history) < scorer.decision_windows:
            return self._result(state, modality, window_score, None, len(history),
                                "collecting the first minute")
        decision = median(history)
        t = scorer.thresholds
        state.above_strict = state.above_strict + 1 if decision > t["t_strict"] else 0
        very_high = t.get("t_very_high", t["t_strict"])
        state.above_very_high = state.above_very_high + 1 if decision > very_high else 0
        if state.above_very_high >= self.very_high_after:
            level = "VERY_HIGH"
        elif state.above_strict >= self.high_after or state.step_up_pending:
            level = "HIGH"
        elif decision > t["t_eer"] or state.above_strict:
            level = "MEDIUM"
        else:
            level = "LOW"
        if level == "HIGH":
            state.step_up_pending = True
        state.level = level
        return self._result(state, modality, window_score, decision, len(history), None)

    def step_up_result(self, state, passed):
        """Record the outcome of a step-up re-authentication."""
        if passed:
            state.scores = {"keyboard": deque(), "mouse": deque()}
            state.above_strict = state.above_very_high = 0
            state.step_up_pending = False
            state.level = "LOW"
        else:
            state.critical = True
            state.level = "CRITICAL"
        return self._result(state, None, None, None, 0, "step-up passed" if passed
                            else "step-up failed")

    def honeypot_touched(self, state):
        state.critical = True
        state.level = "CRITICAL"
        return self._result(state, None, None, None, 0, "honeypot touched")

    @staticmethod
    def _result(state, modality, window_score, decision, windows, note):
        return {
            "risk_state": state.level,
            "action": ACTIONS[state.level],
            "modality": modality,
            "window_score": window_score,
            "decision_score": decision,
            "confidence_genuine": None if decision is None else round(1.0 - decision, 3),
            "windows_used": windows,
            "note": note,
        }
