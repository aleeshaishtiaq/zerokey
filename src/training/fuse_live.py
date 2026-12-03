"""Keyboard + mouse score fusion on live data (1-minute decisions).

Usage (from the repo root):
    python -m src.training.fuse_live --keyboard all15 mlp \
        --mouse mouse27 rf 3

For each live user, the chosen keyboard and mouse models are fitted on that
user's ``train`` windows. Each window score becomes a z-score with the mean
and standard deviation of the user's own genuine ``calibration`` scores (so
both modalities share one scale; higher = less like the user). Keyboard and
mouse rows of the same window share ``session_id`` + ``window_index``. One
decision = weighted mean of the available z-scores in K consecutive windows of
a session (K = 4 is one minute); mouse windows count only with at least the
given number of strokes. The keyboard weight is chosen on calibration; the
threshold is where FAR = FRR on calibration; metrics are reported on test.
"""

import argparse
import json
from pathlib import Path

import numpy as np

from src.training.data import DEFAULT_DATA_DIR, FEATURE_SETS, read_windows, window_file
from src.training.classifiers import BINARY_MODEL_NAMES, BinaryUserModel, negative_users
from src.training.metrics import auc, eer, far_frr, threshold_at_far
from src.training.models import UserModel

KEYBOARD_WEIGHTS = (0.5, 0.67, 0.8)


def load(data_dir, modality, split, features, min_strokes=0):
    rows = []
    for window in read_windows(window_file(data_dir, "live", modality, split)):
        values = window[f"{modality}_features"]
        if modality == "mouse" and values.get("stroke_count", 0) < min_strokes:
            continue
        rows.append(((window["user_id"], window["session_id"], window["window_index"]),
                     [float(values[name]) for name in features]))
    return rows


def fitted(model_name, rows, user, seed):
    """Fit one user model on train rows (binary models also get negatives)."""
    x = np.array([v for (u, _, _), v in rows if u == user], dtype=float)
    if model_name in BINARY_MODEL_NAMES:
        users = {u for (u, _, _), _ in rows}
        negatives = negative_users(user, users, seed)
        impostor = np.array([v for (u, _, _), v in rows if u in negatives], dtype=float)
        return BinaryUserModel(model_name, random_state=seed).fit(x, impostor)
    return UserModel(model_name, random_state=seed).fit(x)


def zscores(model, rows, reference):
    """Scores of ``rows`` as z-scores against the user's genuine calibration scores."""
    if not rows:
        return {}
    scores = model.score(np.array([v for _, v in rows], dtype=float))
    mean, std = float(np.mean(reference)), float(np.std(reference)) or 1.0
    return {key: (s - mean) / std for (key, _), s in zip(rows, scores)}


def decisions(kb, ms, user, weight, windows):
    """Fused decisions per (user, session): returns (genuine, impostor) scores."""
    keys = sorted(set(kb) | set(ms))
    genuine, impostor = [], []
    by_session = {}
    for key in keys:
        by_session.setdefault(key[:2], []).append(key)
    for (owner, _), session_keys in by_session.items():
        values = []
        for key in session_keys:
            parts = []
            if key in kb:
                parts.append((weight, kb[key]))
            if key in ms:
                parts.append((1 - weight, ms[key]))
            total = sum(w for w, _ in parts)
            values.append(sum(w * s for w, s in parts) / total)
        for start in range(len(values) - windows + 1):
            score = float(np.mean(values[start:start + windows]))
            (genuine if owner == user else impostor).append(score)
    return np.array(genuine), np.array(impostor)


def run(data_dir, keyboard, mouse, windows=4, seed=42):
    kb_set, kb_model = keyboard
    ms_set, ms_model, min_strokes = mouse
    kb_features = FEATURE_SETS["keyboard"][kb_set]
    ms_features = FEATURE_SETS["mouse"][ms_set]
    data = {
        split: (load(data_dir, "keyboard", split, kb_features),
                load(data_dir, "mouse", split, ms_features, min_strokes))
        for split in ("train", "calibration", "test")
    }
    users = sorted({key[0] for key, _ in data["train"][0]})
    results = {}
    for mode, weights in (("keyboard_only", (1.0,)), ("mouse_only", (0.0,)),
                          ("fused", KEYBOARD_WEIGHTS)):
        per_user = []
        for user in users:
            kb_model_fit = fitted(kb_model, data["train"][0], user, seed)
            ms_model_fit = fitted(ms_model, data["train"][1], user, seed)
            z = {}
            for split in ("calibration", "test"):
                kb_rows, ms_rows = data[split]
                kb_ref = kb_model_fit.score(np.array(
                    [v for (u, _, _), v in data["calibration"][0] if u == user], dtype=float))
                ms_ref = ms_model_fit.score(np.array(
                    [v for (u, _, _), v in data["calibration"][1] if u == user], dtype=float))
                z[split] = (
                    zscores(kb_model_fit, kb_rows, kb_ref) if mode != "mouse_only" else {},
                    zscores(ms_model_fit, ms_rows, ms_ref) if mode != "keyboard_only" else {},
                )
            best = None
            for weight in weights:
                cal_g, cal_i = decisions(*z["calibration"], user, weight, windows)
                cal_eer, threshold = eer(cal_g, cal_i)
                if best is None or cal_eer < best[0]:
                    best = (cal_eer, threshold, weight)
            cal_eer, threshold, weight = best
            test_g, test_i = decisions(*z["test"], user, weight, windows)
            far, frr = far_frr(test_g, test_i, threshold)
            cal_g, cal_i = decisions(*z["calibration"], user, weight, windows)
            far5, frr5 = far_frr(test_g, test_i, threshold_at_far(cal_i))
            per_user.append({
                "user_id": user, "keyboard_weight": weight, "calibration_eer": cal_eer,
                "test_eer": eer(test_g, test_i)[0], "test_auc": auc(test_g, test_i),
                "test_far": far, "test_frr": frr, "test_far_at_far5": far5,
                "test_frr_at_far5": frr5, "test_genuine_decisions": int(test_g.size),
            })
        results[mode] = {
            "per_user": per_user,
            **{f"{k}_mean": float(np.mean([r[k] for r in per_user]))
               for k in ("calibration_eer", "test_eer", "test_auc", "test_far", "test_frr",
                         "test_far_at_far5", "test_frr_at_far5")},
            "test_genuine_decisions": int(sum(r["test_genuine_decisions"] for r in per_user)),
        }
    return results


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR)
    parser.add_argument("--keyboard", nargs=2, metavar=("SET", "MODEL"), required=True)
    parser.add_argument("--mouse", nargs=3, metavar=("SET", "MODEL", "MIN_STROKES"),
                        required=True)
    parser.add_argument("--decision-windows", type=int, default=4)
    parser.add_argument("--output", type=Path, default=None)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args(argv)
    mouse = (args.mouse[0], args.mouse[1], int(args.mouse[2]))
    results = run(args.data_dir, tuple(args.keyboard), mouse, args.decision_windows, args.seed)
    results["config"] = {"keyboard": args.keyboard, "mouse": args.mouse,
                         "decision_windows": args.decision_windows, "seed": args.seed}
    text = json.dumps(results, indent=2)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(text, encoding="utf-8")
    for mode in ("keyboard_only", "mouse_only", "fused"):
        r = results[mode]
        print(f"{mode:14s} cal EER {r['calibration_eer_mean']:.3f}  test EER {r['test_eer_mean']:.3f}"
              f"  AUC {r['test_auc_mean']:.3f}  FAR {r['test_far_mean']:.2f}"
              f"  FRR {r['test_frr_mean']:.2f}  FRR@FAR5 {r['test_frr_at_far5_mean']:.2f}"
              f"  decisions {r['test_genuine_decisions']}")


if __name__ == "__main__":
    main()
