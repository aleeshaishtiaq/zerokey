"""Exported Random Forest scores exactly like scikit-learn."""

import pytest

np = pytest.importorskip("numpy")
pytest.importorskip("sklearn")

from src.risk.forest_export import export_bundle  # noqa: E402
from src.risk.forest_scorer import ForestScorer  # noqa: E402
from src.training.classifiers import BinaryUserModel  # noqa: E402

FEATURES = ["a", "b", "c"]


def _bundle():
    rng = np.random.default_rng(0)
    genuine = rng.normal(0, 1, (200, 3))
    impostor = rng.normal(2, 1, (400, 3))
    model = BinaryUserModel("rf", params={"n_estimators": 20, "n_jobs": 1}).fit(genuine, impostor)
    return {
        "user_id": "u1", "modality": "keyboard", "model_name": "rf", "feature_set": "t",
        "features": FEATURES, "model": model, "decision_windows": 4, "min_strokes": 0,
        "thresholds": {"t_eer": 0.5, "t_strict": 0.7, "t_far5": 0.3, "t_very_high": 0.8},
    }, genuine, impostor


def test_exported_forest_matches_scikit_learn():
    bundle, genuine, impostor = _bundle()
    scorer = ForestScorer(export_bundle(bundle, {"calibration_eer": 0.1}))
    x = np.vstack([genuine[:50], impostor[:50]])
    expected = bundle["model"].score(x)
    got = [scorer.score(dict(zip(FEATURES, row))) for row in x]
    assert np.max(np.abs(np.array(got) - expected)) < 1e-6
