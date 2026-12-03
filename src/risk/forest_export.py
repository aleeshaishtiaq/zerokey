"""Export a final Random Forest user model to plain JSON for the API.

Usage (from the repo root):
    python -m src.risk.forest_export --models data/processed/models/final/v9/live \
        --output data/processed/models/api/v9

The API runs on Vercel, where scikit-learn and SciPy make the function too
large. A Random Forest is only a set of decision trees, so each tree is
written out as arrays (feature, threshold, left, right, genuine share) and
``forest_scorer.py`` evaluates them in plain Python with the same result as
``predict_proba``. The scaler is written as mean / scale.

Output: one ``<user>__<modality>.json`` per user and modality. The file keeps
the user ID (needed to look the model up) but drops the list of other users
that were used as training negatives.
"""

import argparse
import json
from pathlib import Path

import joblib
import numpy as np

FORMAT_VERSION = 1


def export_bundle(bundle, card=None):
    """Return a JSON-ready dict for one saved ``finalize`` bundle.

    ``card`` is the modality's entry of ``model_card.json``; its calibration
    EER is kept so the risk agent can skip a model that is not reliable.
    """
    model = bundle["model"]
    estimator = getattr(model, "estimator", None)
    if estimator is None or not hasattr(estimator, "estimators_"):
        raise ValueError("only Random Forest bundles can be exported")
    genuine_column = list(estimator.classes_).index(1.0)
    trees = []
    for tree in estimator.estimators_:
        t = tree.tree_
        values = t.value[:, 0, :]
        totals = values.sum(axis=1)
        share = np.divide(values[:, genuine_column], totals,
                          out=np.zeros_like(totals), where=totals > 0)
        trees.append({
            "feature": t.feature.astype(int).tolist(),
            "threshold": [float(x) for x in t.threshold],
            "left": t.children_left.astype(int).tolist(),
            "right": t.children_right.astype(int).tolist(),
            "genuine": [round(float(x), 6) for x in share],
        })
    return {
        "format_version": FORMAT_VERSION,
        "user_id": bundle["user_id"],
        "modality": bundle["modality"],
        "model_name": bundle["model_name"],
        "feature_set": bundle["feature_set"],
        "features": list(bundle["features"]),
        "scaler_mean": [float(x) for x in model.scaler.mean_],
        "scaler_scale": [float(x) for x in model.scaler.scale_],
        "trees": trees,
        "decision_windows": bundle["decision_windows"],
        "min_strokes": bundle["min_strokes"],
        "thresholds": bundle["thresholds"],
        "calibration_eer": None if card is None else card.get("calibration_eer"),
        "data_version": bundle.get("data_version"),
        "score_direction": "higher = less like the user",
    }


def safe_name(text):
    return "".join(c if c.isalnum() or c in "-_." else "_" for c in str(text))


def export_folder(models_dir, output_dir):
    output_dir.mkdir(parents=True, exist_ok=True)
    written = []
    for path in sorted(models_dir.glob("*/*.joblib")):
        bundle = joblib.load(path)
        card_path = path.parent / "model_card.json"
        cards = json.loads(card_path.read_text(encoding="utf-8")) if card_path.exists() else {}
        exported = export_bundle(bundle, cards.get(bundle["modality"]))
        target = output_dir / f"{safe_name(exported['user_id'])}__{exported['modality']}.json"
        target.write_text(json.dumps(exported, separators=(",", ":")), encoding="utf-8")
        written.append(target)
    return written


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--models", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args(argv)
    for path in export_folder(args.models, args.output):
        print(f"{path} ({path.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
