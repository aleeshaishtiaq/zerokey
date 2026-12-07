"""--live-session-split-user splits one live user by whole sessions."""

from collections import Counter
from datetime import datetime, timezone

from src.data_pipeline.prepare_training_windows import (
    V2_MOUSE_FEATURES,
    V3_MOUSE_FEATURES,
    live_rows,
)

MOUSE = {"path_length_px": 500.0, "displacement_px": 300.0,
         "average_velocity_px_per_second": 250.0, "direction_changes_per_second": 2.0,
         "straightness_ratio": 0.6} | {name: 1.0 for name in V2_MOUSE_FEATURES + V3_MOUSE_FEATURES}


def records(user, sessions, per_session=5, strokes=4):
    rows = []
    for number in range(sessions):
        for minute in range(per_session):
            mouse = dict(MOUSE) | {"stroke_count": strokes}
            rows.append({"user_id": user, "device_id": "d", "session_id": f"{user}-{number}",
                         "timestamp": f"2026-12-{number + 1:02d}T10:{minute:02d}:00+00:00",
                         "keyboard_features": {}, "mouse_features": mouse})
    return rows


def test_sessions_stay_whole_and_every_split_gets_some():
    data = records("auth0|a", 10)
    _, mouse, _, _ = live_rows(data, Counter(), session_split_users={"L01"})
    per_session = {}
    for row in mouse:
        per_session.setdefault(row["session_id"], set()).add(row["split"])
    assert all(len(splits) == 1 for splits in per_session.values())
    used = Counter(next(iter(s)) for s in per_session.values())
    assert used == {"train": 6, "calibration": 2, "test": 2}


def test_other_users_keep_the_date_split():
    data = records("auth0|a", 5) + records("auth0|b", 5)
    test_from = datetime(2026, 12, 4, tzinfo=timezone.utc)
    _, mouse, _, _ = live_rows(data, Counter(), test_from=test_from,
                               session_split_users={"auth0|b"})
    l01 = {row["session_id"]: row["split"] for row in mouse if row["subject_id"] == "L01"}
    assert l01["auth0|a-3"] == "test" and l01["auth0|a-4"] == "test"
    assert l01["auth0|a-0"] != "test"
    l02 = Counter(row["split"] for row in mouse if row["subject_id"] == "L02")
    assert set(l02) == {"train", "calibration", "test"}
