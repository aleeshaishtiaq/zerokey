"""Two-class (binary) user models, for comparison with the one-class models.

A binary model needs impostor examples during training: it is fitted on the
user's ``train`` windows (label 1) against ``train`` windows of other users
(label 0). The other users are split in two fixed halves per user: one half
gives the training negatives, the other half is kept back so the test can also
be read on impostors the model has never seen ("unseen impostors"). A real
attacker is unseen, so that number is the fair one to compare with the
one-class models, which never see any impostor.

``score`` follows the one-class convention: higher = less like the user
(1 - probability of being the user).
"""

import warnings
import zlib

import numpy as np
from sklearn.ensemble import RandomForestClassifier
from sklearn.exceptions import ConvergenceWarning
from sklearn.neural_network import MLPClassifier
from sklearn.preprocessing import StandardScaler

BINARY_MODEL_NAMES = ("rf", "mlp")
MAX_NEGATIVES_PER_POSITIVE = 5

DEFAULT_BINARY_PARAMS = {
    "rf": {"n_estimators": 300, "min_samples_leaf": 2, "class_weight": "balanced",
           "n_jobs": -1},
    "mlp": {"hidden_layer_sizes": (32, 16), "alpha": 1e-3, "max_iter": 500,
            "early_stopping": True, "validation_fraction": 0.15, "n_iter_no_change": 30},
}


def negative_users(user, users, seed=42):
    """Fixed half of the other users that give training negatives for ``user``."""
    others = sorted(u for u in users if u != user)
    rng = np.random.default_rng(zlib.crc32(f"{user}|{seed}".encode()))
    if len(others) <= 1:
        return set(others)
    chosen = rng.choice(len(others), size=(len(others) + 1) // 2, replace=False)
    return {others[i] for i in chosen}


class BinaryUserModel:
    """A two-class model for one user and one modality."""

    def __init__(self, name, random_state=42, params=None):
        if name not in BINARY_MODEL_NAMES:
            raise ValueError(f"unknown binary model {name!r}")
        self.name = name
        self.random_state = random_state
        self.params = dict(DEFAULT_BINARY_PARAMS[name], **(params or {}))
        self.scaler = StandardScaler()
        self.estimator = None

    def fit(self, genuine, impostor):
        genuine = np.asarray(genuine, dtype=float)
        impostor = np.asarray(impostor, dtype=float)
        limit = MAX_NEGATIVES_PER_POSITIVE * len(genuine)
        if len(impostor) > limit:
            rng = np.random.default_rng(self.random_state)
            impostor = impostor[rng.choice(len(impostor), size=limit, replace=False)]
        x = np.vstack([genuine, impostor])
        y = np.concatenate([np.ones(len(genuine)), np.zeros(len(impostor))])
        x = self.scaler.fit_transform(x)
        if self.name == "rf":
            self.estimator = RandomForestClassifier(random_state=self.random_state, **self.params)
            self.estimator.fit(x, y)
        else:
            # Oversample the user so both classes weigh the same.
            repeat = max(1, len(impostor) // max(1, len(genuine)))
            xb = np.vstack([np.repeat(x[: len(genuine)], repeat, axis=0), x[len(genuine):]])
            yb = np.concatenate([np.ones(len(genuine) * repeat), np.zeros(len(impostor))])
            order = np.random.default_rng(self.random_state).permutation(len(yb))
            xb, yb = xb[order], yb[order]
            self.estimator = MLPClassifier(random_state=self.random_state, **self.params)
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", ConvergenceWarning)
                self.estimator.fit(xb, yb)
        return self

    def score(self, windows):
        if self.estimator is None:
            raise RuntimeError("model is not fitted")
        scaled = self.scaler.transform(np.asarray(windows, dtype=float))
        genuine_column = list(self.estimator.classes_).index(1.0)
        return 1.0 - self.estimator.predict_proba(scaled)[:, genuine_column]
