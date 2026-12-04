"""Replay live test sessions through the risk agent (offline check).

Usage (from the repo root):
    python -m src.risk.replay --models data/processed/models/api/v9

Every test session is played window by window against its owner's models
(genuine: should stay LOW / MEDIUM) and against every other member's models
(impostor: should reach HIGH). For genuine sessions a passed step-up is
assumed when HIGH is reached. Prints one line per session and model.
"""

import argparse
import collections
import json
from pathlib import Path

from src.risk.agent import RiskAgent, SessionState
from src.risk.forest_scorer import ForestScorer
from src.training.data import DEFAULT_DATA_DIR, read_windows, window_file


def load_scorers(models_dir):
    scorers = collections.defaultdict(dict)
    for path in sorted(Path(models_dir).glob("*.json")):
        exported = json.loads(path.read_text(encoding="utf-8"))
        scorers[exported["user_id"]][exported["modality"]] = ForestScorer(exported)
    return scorers


def test_sessions(data_dir):
    windows, codes = {}, {}
    for modality in ("keyboard", "mouse"):
        for row in read_windows(window_file(data_dir, "live", modality, "test")):
            key = (row["user_id"], row["session_id"], row["window_index"])
            windows.setdefault(key, {})[modality] = row[f"{modality}_features"]
            codes[row["user_id"]] = row["subject_id"]
    sessions = collections.defaultdict(list)
    for key in sorted(windows):
        sessions[key[:2]].append(windows[key])
    return sessions, codes


def replay(models_dir, data_dir):
    scorers = load_scorers(models_dir)
    sessions, codes = test_sessions(data_dir)
    rows = []
    for (owner, session), windows in sessions.items():
        for account, user_scorers in scorers.items():
            agent, state = RiskAgent(user_scorers), SessionState()
            counts, first_high = collections.Counter(), None
            for index, window in enumerate(windows, start=1):
                result = agent.update(state, window.get("keyboard"), window.get("mouse"))
                if result["decision_score"] is None:
                    continue
                counts[result["risk_state"]] += 1
                if result["risk_state"] in ("HIGH", "VERY_HIGH") and first_high is None:
                    first_high = index
                    if account == owner:
                        agent.step_up_result(state, True)
            rows.append({
                "typist": codes.get(owner, owner), "account": codes.get(account, account),
                "session": str(session)[:6], "windows": len(windows),
                "states": dict(counts), "first_high_window": first_high,
            })
    return rows


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--models", type=Path, required=True)
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR)
    args = parser.parse_args(argv)
    rows = replay(args.models, args.data_dir)
    for row in rows:
        kind = "genuine " if row["typist"] == row["account"] else "impostor"
        print(f"{kind} {row['typist']} on {row['account']} {row['session']} "
              f"windows {row['windows']:3d} {row['states']} first HIGH: {row['first_high_window']}")
    genuine = [r for r in rows if r["typist"] == r["account"] and r["windows"] >= 8]
    impostor = [r for r in rows if r["typist"] != r["account"] and r["windows"] >= 8]
    print(f"genuine sessions with a step-up: "
          f"{sum(r['first_high_window'] is not None for r in genuine)} / {len(genuine)}")
    print(f"impostor sessions reaching HIGH: "
          f"{sum(r['first_high_window'] is not None for r in impostor)} / {len(impostor)}")


if __name__ == "__main__":
    main()
