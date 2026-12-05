"""Write the behaviour profile of every UB subject for the admin dashboard.

Reads the clean UB windows in ``data/processed/training`` (made by
``prepare_training_windows.py``) and writes, per subject and recording
session (0, 1, 2), the number of 15-second windows and the median of a few
easy-to-read keyboard and mouse features, plus the median over all subjects.
It also lists each subject's recordings (session ID, task, keyboard device
ID hash) with a per-minute timeline of typing speed and mouse speed, so the
dashboard can show the dataset people like live users.
Output: ``dashboard/src/data/ubProfiles.json``. No raw keys or positions.

    python -m src.training.export_ub_profiles
"""

import argparse
import json
from collections import defaultdict
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_TRAINING = ROOT / "data" / "processed" / "training"
DEFAULT_OUTPUT = ROOT / "dashboard" / "src" / "data" / "ubProfiles.json"

KEYBOARD = {
    "typing_rate": "typing_rate_keystrokes_per_minute",
    "dwell_ms": "dwell_time_ms_median",
    "flight_ms": "pp_latency_ms_median",
    "backspace": "backspace_rate",
    "pauses": "pause_count",
    "rollover": "rollover_ratio",
}
MOUSE = {
    "velocity": "average_velocity_px_per_second",
    "speed_p90": "speed_px_per_second_p90",
    "straightness": "straightness_ratio",
    "strokes": "stroke_count",
    "click_share": "click_stroke_share",
    "direction_changes": "direction_changes_per_second",
}
SPLITS = ("train", "calibration", "test")


def _round(value):
    return None if value is None else float(f"{value:.4g}")


def _medians(rows, names):
    out = {}
    for short, name in names.items():
        values = [r[name] for r in rows if r.get(name) is not None]
        out[short] = _round(median(values)) if values else None
    return out


def _load(training_dir: Path, modality: str, recordings=None):
    groups = defaultdict(list)
    conditions = defaultdict(lambda: defaultdict(int))
    recordings = recordings if recordings is not None else {}
    for split in SPLITS:
        path = training_dir / f"ub_{modality}_{split}_clean.jsonl"
        with path.open(encoding="utf-8") as handle:
            for line in handle:
                row = json.loads(line)
                user, session = row["user_id"], int(row["session"])
                features = row[f"{modality}_features"]
                groups[(user, session)].append(features)
                conditions[user][row.get("condition", "unknown")] += 1
                rec = recordings.setdefault(row["session_id"], {
                    "user": user, "session": session, "condition": row.get("condition"),
                    "device_id": row["device_id"], "keyboard": defaultdict(list),
                    "mouse": defaultdict(list)})
                minute = int(row.get("window_offset_ms", 0) // 60000)
                value = features.get("typing_rate_keystrokes_per_minute" if modality == "keyboard"
                                     else "average_velocity_px_per_second")
                rec[modality][minute].append(value or 0)
    return groups, conditions


def _timeline(per_minute, length):
    return [round(median(per_minute[m])) if per_minute.get(m) else None for m in range(length)]


def _recordings(recordings):
    by_user = defaultdict(list)
    for session_id, rec in sorted(recordings.items()):
        minutes = [m for part in ("keyboard", "mouse") for m in rec[part]]
        length = max(minutes) + 1 if minutes else 0
        by_user[rec["user"]].append({
            "session_id": session_id,
            "session": rec["session"],
            "task": int(session_id[-1]) + 1,
            "condition": rec["condition"],
            "device_id": rec["device_id"],
            "minutes": length,
            "keyboard_windows": sum(len(v) for v in rec["keyboard"].values()),
            "mouse_windows": sum(len(v) for v in rec["mouse"].values()),
            "typing": _timeline(rec["keyboard"], length),
            "mouse_speed": _timeline(rec["mouse"], length),
        })
    return by_user


def build(training_dir: Path) -> dict:
    recordings = {}
    kb, kb_conditions = _load(training_dir, "keyboard", recordings)
    ms, _ = _load(training_dir, "mouse", recordings)
    by_user = _recordings(recordings)
    users = sorted({u for u, _ in kb} | {u for u, _ in ms})
    subjects = []
    for user in users:
        sessions = []
        for session in (0, 1, 2):
            k, m = kb.get((user, session), []), ms.get((user, session), [])
            sessions.append({
                "session": session,
                "keyboard_windows": len(k),
                "mouse_windows": len(m),
                "keyboard": _medians(k, KEYBOARD) if k else None,
                "mouse": _medians(m, MOUSE) if m else None,
            })
        subjects.append({"id": user, "conditions": dict(kb_conditions[user]), "sessions": sessions,
                         "recordings": by_user.get(user, [])})
    population = []
    for session in (0, 1, 2):
        k = [f for (u, s), rows in kb.items() if s == session for f in rows]
        m = [f for (u, s), rows in ms.items() if s == session for f in rows]
        population.append({"session": session, "keyboard": _medians(k, KEYBOARD),
                           "mouse": _medians(m, MOUSE)})
    return {"window_seconds": 15, "population": population, "subjects": subjects}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--training-dir", type=Path, default=DEFAULT_TRAINING)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args(argv)
    result = build(args.training_dir)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(result['subjects'])} UB subjects written to {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
