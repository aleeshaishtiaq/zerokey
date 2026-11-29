"""--live-require-v2 drops windows of an older extension instead of v2 itself."""

from collections import Counter

from src.data_pipeline.prepare_training_windows import (
    V2_MOUSE_FEATURES,
    V3_MOUSE_FEATURES,
    live_rows,
)

BASE = {"path_length_px": 500.0, "displacement_px": 300.0,
        "average_velocity_px_per_second": 250.0, "direction_changes_per_second": 2.0,
        "straightness_ratio": 0.6}


def record(minute, new_extension):
    mouse = dict(BASE)
    if new_extension:
        mouse |= {name: 1.0 for name in V2_MOUSE_FEATURES + V3_MOUSE_FEATURES}
    return {"user_id": "auth0|a", "device_id": "d", "session_id": "s",
            "timestamp": f"2026-11-28T10:{minute:02d}:00+00:00",
            "keyboard_features": {}, "mouse_features": mouse}


def test_old_windows_are_dropped_and_v2_is_kept():
    records = [record(0, False)] + [record(minute, True) for minute in range(1, 6)]
    report = Counter()
    _, mouse, _, _ = live_rows(records, report, require_v2=True)

    assert len(mouse) == 5
    assert all("stroke_count" in row["mouse_features"] for row in mouse)
    assert report["live_mouse_dropped_without_v2"] == 1


def test_without_the_option_mixed_files_lose_v2():
    records = [record(0, False)] + [record(minute, True) for minute in range(1, 6)]
    _, mouse, _, _ = live_rows(records, Counter())

    assert len(mouse) == 6
    assert not any("stroke_count" in row["mouse_features"] for row in mouse)
