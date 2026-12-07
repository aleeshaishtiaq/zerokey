"""--live-test-from-user gives one live user a later test start than the others."""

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


def record(user, day):
    return {"user_id": user, "device_id": "d", "session_id": f"{user}-{day}",
            "timestamp": f"2026-12-{day:02d}T10:00:00+00:00",
            "keyboard_features": {}, "mouse_features": dict(MOUSE)}


def splits(mouse):
    return {(row["subject_id"], row["session_id"]): row["split"] for row in mouse}


def test_user_override_moves_the_test_start_for_that_user_only():
    records = [record(user, day) for user in ("auth0|a", "auth0|b") for day in (1, 2, 3)]
    test_from = datetime(2026, 12, 2, tzinfo=timezone.utc)
    override = {"L02": datetime(2026, 12, 3, tzinfo=timezone.utc)}

    _, mouse, _, _ = live_rows(records, Counter(), test_from=test_from, test_from_user=override)
    result = splits(mouse)

    assert result[("L01", "auth0|a-2")] == "test"
    assert result[("L01", "auth0|a-3")] == "test"
    assert result[("L02", "auth0|b-2")] != "test"
    assert result[("L02", "auth0|b-3")] == "test"


def test_override_by_user_id_also_works():
    records = [record("auth0|a", day) for day in (1, 2, 3)]
    override = {"auth0|a": datetime(2026, 12, 3, tzinfo=timezone.utc)}

    _, mouse, _, _ = live_rows(records, Counter(), test_from_user=override)
    result = splits(mouse)

    assert result[("L01", "auth0|a-2")] != "test"
    assert result[("L01", "auth0|a-3")] == "test"
