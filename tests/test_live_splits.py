"""Live data splits: --live-test-from, --live-from and the split inside each session."""

from collections import Counter
from datetime import datetime, timezone

from src.data_pipeline.prepare_training_windows import assign_live_splits, live_rows

MOUSE = {"path_length_px": 500.0, "displacement_px": 300.0,
         "average_velocity_px_per_second": 250.0, "direction_changes_per_second": 2.0,
         "straightness_ratio": 0.6}


def record(user, session, day, minute):
    return {"user_id": user, "device_id": "d", "session_id": session,
            "timestamp": f"2026-11-{day:02d}T10:{minute:02d}:00+00:00",
            "keyboard_features": {}, "mouse_features": dict(MOUSE)}


def splits_of(rows, session):
    return [row["split"] for row in rows if row["session_id"] == session]


def test_windows_from_the_test_start_are_test_only():
    records = ([record("auth0|a", "early", 26, m) for m in range(8)]
               + [record("auth0|a", "late", 30, m) for m in range(4)])
    test_from = datetime(2026, 11, 30, tzinfo=timezone.utc)

    _, mouse, _, _ = live_rows(records, Counter(), test_from=test_from)

    assert set(splits_of(mouse, "late")) == {"test"}
    assert "test" not in splits_of(mouse, "early")


def test_with_a_test_start_earlier_sessions_are_train_and_calibration():
    records = [record("auth0|a", "early", 26, m) for m in range(8)]
    test_from = datetime(2026, 11, 30, tzinfo=timezone.utc)

    _, mouse, _, _ = live_rows(records, Counter(), test_from=test_from)

    # 75 % train, 25 % calibration, earliest windows first
    assert splits_of(mouse, "early") == ["train"] * 6 + ["calibration"] * 2


def test_without_a_test_start_each_session_holds_its_own_test_part():
    records = [record("auth0|a", "only", 26, m) for m in range(10)]

    _, mouse, _, _ = live_rows(records, Counter())

    # 60 % train, 20 % calibration, 20 % test, in time order
    assert splits_of(mouse, "only") == ["train"] * 6 + ["calibration"] * 2 + ["test"] * 2


def test_live_from_drops_older_records_and_counts_them():
    records = ([record("auth0|a", "old", 20, m) for m in range(3)]
               + [record("auth0|a", "new", 28, m) for m in range(4)])
    report = Counter()

    _, mouse, _, _ = live_rows(records, report,
                               live_from=datetime(2026, 11, 28, tzinfo=timezone.utc))

    assert {row["session_id"] for row in mouse} == {"new"}
    assert report["live_records_before_live_from"] == 3


def test_users_get_stable_labels_in_sorted_order():
    records = [record("auth0|b", "s2", 26, 0), record("auth0|a", "s1", 26, 0)]

    _, _, _, subject_of = live_rows(records, Counter())

    assert subject_of == {"auth0|a": "L01", "auth0|b": "L02"}


def test_duplicate_records_are_dropped():
    records = [record("auth0|a", "s", 26, 0)] * 3
    report = Counter()

    _, mouse, _, _ = live_rows(records, report)

    assert len(mouse) == 1
    assert report["live_records_duplicate"] == 2


def test_each_session_is_cut_on_its_own():
    """A long session cannot end up wholly in training: every session is split separately."""
    rows = ([{"subject_id": "L01", "session_id": "long", "split": "round1"} for _ in range(8)]
            + [{"subject_id": "L01", "session_id": "short", "split": "round1"} for _ in range(4)])

    assign_live_splits(rows, has_round2=True)

    long_splits = [r["split"] for r in rows if r["session_id"] == "long"]
    short_splits = [r["split"] for r in rows if r["session_id"] == "short"]
    assert long_splits == ["train"] * 6 + ["calibration"] * 2
    assert short_splits == ["train"] * 3 + ["calibration"]


def test_rows_already_marked_test_are_left_alone():
    rows = ([{"subject_id": "L01", "session_id": "s", "split": "round1"} for _ in range(4)]
            + [{"subject_id": "L01", "session_id": "t", "split": "test"} for _ in range(2)])

    assign_live_splits(rows, has_round2=True)

    assert [r["split"] for r in rows if r["session_id"] == "t"] == ["test", "test"]
