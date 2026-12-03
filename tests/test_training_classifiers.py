import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("sklearn")

from src.training.classifiers import BinaryUserModel, negative_users  # noqa: E402
from src.training.metrics import far_frr, threshold_at_far  # noqa: E402
from src.training.run_grid import random_splits  # noqa: E402


def test_negative_users_is_fixed_half_without_the_user():
    users = [f"u{i}" for i in range(9)]
    first = negative_users("u0", users)
    assert first == negative_users("u0", users)
    assert "u0" not in first
    assert len(first) == 4


def test_binary_model_scores_user_lower_than_others():
    rng = np.random.default_rng(0)
    genuine = rng.normal(0, 1, (200, 4))
    impostor = rng.normal(3, 1, (400, 4))
    for name in ("rf", "mlp"):
        model = BinaryUserModel(name).fit(genuine, impostor)
        assert model.score(genuine[:50]).mean() < model.score(impostor[:50]).mean()


def test_threshold_at_far_keeps_far_at_target():
    impostor = np.arange(100.0)
    threshold = threshold_at_far(impostor, 0.05)
    far, _ = far_frr([0.0], impostor, threshold)
    assert far <= 0.05


def test_random_splits_keep_every_window_once():
    x = np.arange(60, dtype=float).reshape(-1, 1)
    users = np.array(["a"] * 30 + ["b"] * 30)
    sessions = np.array(["s1"] * 15 + ["s2"] * 15 + ["s3"] * 30)
    splits = {"train": (x[:40], users[:40], sessions[:40]),
              "calibration": (x[40:50], users[40:50], sessions[40:50]),
              "test": (x[50:], users[50:], sessions[50:])}
    out = random_splits(splits, seed=1)
    values = np.sort(np.concatenate([out[s][0].ravel() for s in out]))
    assert np.array_equal(values, x.ravel())
    assert len(out["train"][0]) == 42
