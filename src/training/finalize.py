"""Fit and save the final per-user models for one source and modality.

Usage (from the repo root):
    python -m src.training.finalize --source live --modality keyboard \
        --feature-set all15 --model iforest --decision-windows 4

Each user's model is fitted on that user's ``train`` windows. Scores follow
the training convention: higher = less like the user; a decision (mean of K
consecutive window scores in a session) is accepted when score <= threshold.

Thresholds per user, all from calibration only:
    t_eer     where FAR = FRR on calibration decisions (balanced).
    t_strict  99th percentile of the user's genuine calibration decisions;
              above it the decision is very unlike the user.
    t_far5    highest score at which at most 5% of impostor calibration
              decisions are accepted (the "few false accepts" setting).
    t_very_high  median impostor calibration decision (a typical impostor
              minute), never below t_strict; used for the VERY HIGH state.
Risk state: score <= t_eer -> low; t_eer < score <= t_strict -> medium
(step-up check); score > t_strict -> high.

Writes, per user, ``<output>/<source>/<safe user id>/<modality>.joblib`` and
``model_card.json`` (shared by the user's modalities), plus ``summary.json``.
Test metrics are read once, for reporting only.
"""

import argparse
import json
import time
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np

from src.training.data import DEFAULT_DATA_DIR, FEATURE_SETS
from src.training.metrics import auc, eer, far_frr
from src.training.classifiers import DEFAULT_BINARY_PARAMS
from src.training.metrics import threshold_at_far
from src.training.models import DEFAULT_PARAMS
from src.training.run_grid import fit_user
from src.training.train_ub import DEFAULT_OUTPUT_ROOT, decision_scores, load_splits

STRICT_PERCENTILE = 99


def safe_name(user_id):
    """Folder name for a user id (``|`` is not allowed in Windows paths)."""
    return "".join(c if c.isalnum() or c in "-_." else "_" for c in str(user_id))


def user_decisions(model, split, user, windows):
    x, users, sessions = split
    decided, owners = decision_scores(model.score(x), users, sessions, windows)
    return decided[owners == user], decided[owners != user]


def finalize(source, modality, feature_set, model_name, data_dir, output_root,
             min_strokes=0, windows=4, seed=42, data_version="v8"):
    features = FEATURE_SETS[modality][feature_set]
    users, splits, coverage = load_splits(
        data_dir, modality, features, min_strokes=min_strokes or None, source=source,
    )
    rows = []
    timings = []
    for user in users:
        train_x, train_users, _ = splits["train"]
        model, unseen = fit_user(model_name, user, users, splits, seed)
        cal_g, cal_i = user_decisions(model, splits["calibration"], user, windows)
        test_g, test_i = user_decisions(model, splits["test"], user, windows)
        if not (cal_g.size and cal_i.size and test_g.size and test_i.size):
            continue
        cal_eer, t_eer = eer(cal_g, cal_i)
        t_strict = max(float(np.percentile(cal_g, STRICT_PERCENTILE)), float(t_eer))
        t_far5 = threshold_at_far(cal_i)
        t_very_high = max(float(np.median(cal_i)), t_strict)
        far_5, frr_5 = far_frr(test_g, test_i, t_far5)
        far, frr = far_frr(test_g, test_i, t_eer)
        far_s, frr_s = far_frr(test_g, test_i, t_strict)
        one = train_x[train_users == user][:1]
        start = time.perf_counter()
        for _ in range(20):
            model.score(one)
        timings.append((time.perf_counter() - start) / 20 * 1000)

        bundle = {
            "user_id": user, "source": source, "modality": modality,
            "feature_set": feature_set, "features": list(features),
            "model_name": model_name, "params": (DEFAULT_PARAMS | DEFAULT_BINARY_PARAMS)[model_name],
            "impostors_seen_in_training": sorted(set(users) - (unseen or set()) - {user})
            if unseen is not None else [],
            "model": model, "decision_windows": windows, "min_strokes": min_strokes,
            "thresholds": {"t_eer": float(t_eer), "t_strict": t_strict, "t_far5": t_far5,
                           "t_very_high": t_very_high},
            "score_direction": "higher = less like the user; accept when score <= t_eer",
            "data_version": data_version, "seed": seed,
        }
        user_dir = output_root / source / safe_name(user)
        user_dir.mkdir(parents=True, exist_ok=True)
        joblib.dump(bundle, user_dir / f"{modality}.joblib")
        card_path = user_dir / "model_card.json"
        card = json.loads(card_path.read_text(encoding="utf-8")) if card_path.exists() else {}
        card[modality] = {k: v for k, v in bundle.items() if k != "model"} | {
            "train_windows": int(np.sum(train_users == user)),
            "calibration_eer": float(cal_eer), "test_eer": float(eer(test_g, test_i)[0]),
            "test_auc": float(auc(test_g, test_i)), "test_far_at_t_eer": float(far),
            "test_frr_at_t_eer": float(frr), "test_far_at_t_strict": float(far_s),
            "test_frr_at_t_strict": float(frr_s), "test_far_at_t_far5": float(far_5),
            "test_frr_at_t_far5": float(frr_5),
            "saved_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
        card_path.write_text(json.dumps(card, indent=2), encoding="utf-8")
        rows.append(card[modality])

    keys = ("calibration_eer", "test_eer", "test_auc", "test_far_at_t_eer",
            "test_frr_at_t_eer", "test_far_at_t_strict", "test_frr_at_t_strict",
            "test_far_at_t_far5", "test_frr_at_t_far5")
    summary = {
        "source": source, "modality": modality, "feature_set": feature_set,
        "model": model_name, "min_strokes": min_strokes, "decision_windows": windows,
        "users": len(rows), "test_window_coverage": coverage,
        **{f"{k}_mean": float(np.mean([r[k] for r in rows])) for k in keys},
        "test_eer_std": float(np.std([r["test_eer"] for r in rows])),
        "score_ms_per_window_mean": float(np.mean(timings)),
        "data_version": data_version, "seed": seed,
    }
    out = output_root / source / f"summary_{modality}.json"
    out.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return summary


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--source", choices=("ub", "live"), required=True)
    parser.add_argument("--modality", choices=("keyboard", "mouse"), required=True)
    parser.add_argument("--feature-set", required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--min-strokes", type=int, default=0)
    parser.add_argument("--decision-windows", type=int, default=4)
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR)
    parser.add_argument("--output-root", type=Path, default=DEFAULT_OUTPUT_ROOT / "final")
    parser.add_argument("--data-version", default="v8")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args(argv)
    summary = finalize(args.source, args.modality, args.feature_set, args.model,
                       args.data_dir, args.output_root, args.min_strokes,
                       args.decision_windows, args.seed, args.data_version)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
