"""Run the full training grid (all models, feature sets and decision lengths)
for one source and modality, fitting each user's model once.

Usage (from the repo root):
    python -m src.training.run_grid --source ub --modality keyboard
    python -m src.training.run_grid --source live --modality mouse --min-strokes 0 2
    python -m src.training.run_grid --source live --modality keyboard --models rf mlp
    python -m src.training.run_grid --source live --modality keyboard --split-mode random

Same rules and functions as ``train_ub``: per-user models fitted on ``train``,
threshold where FAR = FRR on ``calibration`` (the validation set), metrics on
``test``; impostors are the other users of the same source and split. Each
model is fitted once and evaluated for every ``--decision-windows`` value
(4 = one minute).

Models: the one-class models of ``models.py`` (ocsvm, iforest, autoencoder)
learn from the user's windows only; the binary models of ``classifiers.py``
(rf, mlp) also learn from other users' windows (see that module for the
"unseen impostors" rule).

Split modes:
    time    (default) the splits written by the data pipeline: train and
            calibration from earlier sessions/days, test from later ones.
    random  every user's windows from all three splits pooled and shuffled,
            70% train / 15% calibration / 15% test (seed fixed). Windows of
            the same session land in train and test, so this is easier than
            the time split; it is reported only for comparison.

Extra columns besides EER: ``train_eer`` (same model on its own training
windows; a large gap to test EER means overfitting) and FAR-focused results
at a threshold chosen on calibration so that at most 5% of impostor decisions
are accepted (``test_far_at_far5`` / ``test_frr_at_far5``).
Writes ``grid.csv`` (one row per configuration) and ``per_user.csv``.
"""

import argparse
import csv
import json
import logging
import time
from datetime import datetime
from pathlib import Path

import numpy as np

from src.training.classifiers import BINARY_MODEL_NAMES, BinaryUserModel, negative_users
from src.training.data import DEFAULT_DATA_DIR, FEATURE_SETS
from src.training.metrics import auc, eer, far_frr, threshold_at_far
from src.training.models import MODEL_NAMES, UserModel
from src.training.train_ub import DEFAULT_OUTPUT_ROOT, decision_scores, load_splits

log = logging.getLogger("run_grid")
ALL_MODELS = MODEL_NAMES + BINARY_MODEL_NAMES
SPLITS = ("train", "calibration", "test")
RANDOM_FRACTIONS = (0.70, 0.15)
FAR_TARGET = 0.05
GRID_COLUMNS = (
    "source", "modality", "split_mode", "feature_set", "model", "min_strokes",
    "decision_windows", "users", "test_window_coverage", "train_eer_mean",
    "calibration_eer_mean", "test_eer_mean", "test_eer_std", "test_auc_mean",
    "test_far_mean", "test_frr_mean", "test_far_at_far5_mean", "test_frr_at_far5_mean",
    "test_eer_unseen_mean", "test_genuine_decisions", "seconds_per_user",
)


def random_splits(splits, seed=42):
    """Pool each user's windows from all splits and reassign them at random."""
    x = np.concatenate([splits[s][0] for s in SPLITS])
    users = np.concatenate([splits[s][1] for s in SPLITS])
    sessions = np.concatenate([splits[s][2] for s in SPLITS])
    order = np.arange(len(users))
    rng = np.random.default_rng(seed)
    label = np.empty(len(users), dtype=object)
    for user in np.unique(users):
        index = np.flatnonzero(users == user)
        shuffled = rng.permutation(index)
        n_train = int(round(len(index) * RANDOM_FRACTIONS[0]))
        n_cal = int(round(len(index) * RANDOM_FRACTIONS[1]))
        label[shuffled[:n_train]] = "train"
        label[shuffled[n_train:n_train + n_cal]] = "calibration"
        label[shuffled[n_train + n_cal:]] = "test"
    out = {}
    for split in SPLITS:
        keep = np.flatnonzero(label == split)
        keep = keep[np.lexsort((order[keep], sessions[keep].astype(str), users[keep]))]
        out[split] = (x[keep], users[keep], sessions[keep])
    return out


def evaluate(model, user, splits, windows, unseen=None):
    """Metrics of one fitted user model for one decision length, or None."""
    row = {}
    scores = {}
    owners_of = {}
    for split in SPLITS:
        x, users, sessions = splits[split]
        decided, owners = decision_scores(model.score(x), users, sessions, windows)
        scores[split] = (decided[owners == user], decided[owners != user])
        owners_of[split] = owners
        if not scores[split][0].size or not scores[split][1].size:
            return None
    row["train_eer"], _ = eer(*scores["train"])
    row["calibration_eer"], row["threshold"] = eer(*scores["calibration"])
    row["test_far"], row["test_frr"] = far_frr(*scores["test"], row["threshold"])
    row["test_eer"], _ = eer(*scores["test"])
    row["test_auc"] = auc(*scores["test"])
    t_far5 = threshold_at_far(scores["calibration"][1], FAR_TARGET)
    row["test_far_at_far5"], row["test_frr_at_far5"] = far_frr(*scores["test"], t_far5)
    row["test_eer_unseen"] = row["test_eer"]
    if unseen is not None:
        test_owners = owners_of["test"]
        impostor_owners = test_owners[test_owners != user]
        unseen_scores = scores["test"][1][np.isin(impostor_owners, list(unseen))]
        row["test_eer_unseen"] = (eer(scores["test"][0], unseen_scores)[0]
                                  if unseen_scores.size else float("nan"))
    row["test_genuine"] = int(scores["test"][0].size)
    row["test_impostor"] = int(scores["test"][1].size)
    return row


def fit_user(model_name, user, users, splits, seed):
    """Fit one user model; returns (model, unseen impostor users or None)."""
    train_x, train_users, _ = splits["train"]
    genuine = train_x[train_users == user]
    if model_name in BINARY_MODEL_NAMES:
        negatives = negative_users(user, users, seed)
        impostor = train_x[np.isin(train_users, list(negatives))]
        model = BinaryUserModel(model_name, random_state=seed).fit(genuine, impostor)
        unseen = set(users) - negatives - {user}
        return model, unseen
    return UserModel(model_name, random_state=seed).fit(genuine), None


def run_grid(source, modality, data_dir, feature_sets, models, min_strokes_values,
             windows_values, seed=42, split_mode="time"):
    grid, per_user = [], []
    for min_strokes in min_strokes_values:
        for set_name in feature_sets:
            features = FEATURE_SETS[modality][set_name]
            users, splits, coverage = load_splits(
                data_dir, modality, features, None, min_strokes or None, source,
            )
            if split_mode == "random":
                splits = random_splits(splits, seed)
            for model_name in models:
                started = time.time()
                rows = {windows: [] for windows in windows_values}
                for user in users:
                    model, unseen = fit_user(model_name, user, users, splits, seed)
                    for windows in windows_values:
                        row = evaluate(model, user, splits, windows, unseen)
                        if row is not None:
                            rows[windows].append(dict(row, user_id=user))
                seconds = (time.time() - started) / max(1, len(users))
                for windows, user_rows in rows.items():
                    if not user_rows:
                        continue
                    config = {
                        "source": source, "modality": modality, "split_mode": split_mode,
                        "feature_set": set_name, "model": model_name,
                        "min_strokes": min_strokes, "decision_windows": windows,
                    }

                    def mean(key, user_rows=user_rows):
                        return float(np.nanmean([r[key] for r in user_rows]))

                    test_eer = np.array([r["test_eer"] for r in user_rows])
                    grid.append(dict(
                        config,
                        users=len(user_rows),
                        test_window_coverage=round(coverage, 4),
                        train_eer_mean=mean("train_eer"),
                        calibration_eer_mean=mean("calibration_eer"),
                        test_eer_mean=float(test_eer.mean()),
                        test_eer_std=float(test_eer.std()),
                        test_auc_mean=mean("test_auc"),
                        test_far_mean=mean("test_far"),
                        test_frr_mean=mean("test_frr"),
                        test_far_at_far5_mean=mean("test_far_at_far5"),
                        test_frr_at_far5_mean=mean("test_frr_at_far5"),
                        test_eer_unseen_mean=mean("test_eer_unseen"),
                        test_genuine_decisions=int(sum(r["test_genuine"] for r in user_rows)),
                        seconds_per_user=round(seconds, 3),
                    ))
                    per_user.extend(dict(config, **r) for r in user_rows)
                    log.info("%s %s %s %-9s %-11s strokes>=%d k=%d users=%d train %.3f cal EER "
                             "%.3f test EER %.3f (unseen %.3f) AUC %.3f FRR@FAR5 %.2f",
                             source, modality, split_mode, set_name, model_name, min_strokes,
                             windows, len(user_rows), grid[-1]["train_eer_mean"],
                             grid[-1]["calibration_eer_mean"], grid[-1]["test_eer_mean"],
                             grid[-1]["test_eer_unseen_mean"], grid[-1]["test_auc_mean"],
                             grid[-1]["test_frr_at_far5_mean"])
    return grid, per_user


def write(output_dir, grid, per_user):
    output_dir.mkdir(parents=True, exist_ok=True)
    with open(output_dir / "grid.csv", "w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=GRID_COLUMNS)
        writer.writeheader()
        writer.writerows(grid)
    if per_user:
        with open(output_dir / "per_user.csv", "w", newline="", encoding="utf-8") as handle:
            writer = csv.DictWriter(handle, fieldnames=list(per_user[0]))
            writer.writeheader()
            writer.writerows(per_user)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--source", choices=["ub", "live"], required=True)
    parser.add_argument("--modality", choices=sorted(FEATURE_SETS), required=True)
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR)
    parser.add_argument("--output-dir", type=Path, default=None)
    parser.add_argument("--models", nargs="+", choices=ALL_MODELS, default=list(MODEL_NAMES))
    parser.add_argument("--feature-sets", nargs="+", default=None)
    parser.add_argument("--min-strokes", nargs="+", type=int, default=[0])
    parser.add_argument("--decision-windows", nargs="+", type=int, default=[1, 4])
    parser.add_argument("--split-mode", choices=["time", "random"], default="time")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args(argv)
    if args.modality != "mouse" and any(args.min_strokes):
        parser.error("--min-strokes only applies to --modality mouse")
    feature_sets = args.feature_sets or list(FEATURE_SETS[args.modality])
    output_dir = args.output_dir or (
        DEFAULT_OUTPUT_ROOT / "grid" / f"{args.source}_{args.modality}"
        / datetime.now().strftime("%Y%m%d_%H%M%S"))
    output_dir.mkdir(parents=True, exist_ok=True)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", handlers=[
        logging.StreamHandler(), logging.FileHandler(output_dir / "run.log", encoding="utf-8")])
    grid, per_user = run_grid(args.source, args.modality, args.data_dir, feature_sets,
                              args.models, args.min_strokes, args.decision_windows, args.seed,
                              args.split_mode)
    write(output_dir, grid, per_user)
    with open(output_dir / "config.json", "w", encoding="utf-8") as handle:
        json.dump(vars(args) | {"data_dir": str(args.data_dir), "output_dir": str(output_dir),
                                "feature_sets": feature_sets}, handle, indent=2)
    log.info("done: %s", output_dir)


if __name__ == "__main__":
    main()
