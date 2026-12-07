"""One abrupt window must not raise the risk; a real change of user still must."""

from src.risk.agent import RiskAgent, SessionState


class FixedScorer:
    """Scorer stub that returns the window's 'score' value."""

    def __init__(self):
        self.thresholds = {"t_eer": 0.5, "t_strict": 0.7, "t_very_high": 0.8}
        self.decision_windows = 4
        self.calibration_eer = 0.1

    def usable(self, features):
        return True

    def score(self, features):
        return features["score"]


def _states(scores):
    agent, state = RiskAgent({"keyboard": FixedScorer()}), SessionState()
    return [agent.update(state, {"score": s})["risk_state"] for s in scores]


def test_one_abrupt_window_does_not_reach_high():
    states = _states([0.62] * 6 + [1.0] + [0.62] * 6)
    assert "HIGH" not in states and "VERY_HIGH" not in states


def test_a_lone_spike_in_a_calm_session_stays_low():
    states = _states([0.2] * 6 + [1.0] + [0.2] * 6)
    assert set(states) == {"LOW"}


def test_a_real_change_of_user_still_escalates():
    states = _states([0.2] * 4 + [0.9] * 8)
    assert "HIGH" in states and states[-1] == "VERY_HIGH"
