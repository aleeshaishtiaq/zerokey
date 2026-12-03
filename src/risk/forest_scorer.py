"""Score feature windows with an exported Random Forest (no scikit-learn).

The result equals ``1 - predict_proba(...)[:, genuine]`` of the original
model: higher = less like the user.
"""

import math
import struct


def _float32(value):
    """Round like scikit-learn, which compares tree splits in float32."""
    return struct.unpack("f", struct.pack("f", value))[0]


class ForestScorer:
    def __init__(self, exported):
        self.features = exported["features"]
        self.mean = exported["scaler_mean"]
        self.scale = [s if s else 1.0 for s in exported["scaler_scale"]]
        self.trees = exported["trees"]
        self.thresholds = exported["thresholds"]
        self.decision_windows = int(exported.get("decision_windows", 4))
        self.min_strokes = int(exported.get("min_strokes") or 0)
        self.user_id = exported.get("user_id")
        self.modality = exported.get("modality")
        self.calibration_eer = exported.get("calibration_eer")

    def vector(self, features):
        """Scaled feature vector from a feature dict (missing values -> 0)."""
        out = []
        for name, mean, scale in zip(self.features, self.mean, self.scale):
            value = features.get(name)
            value = 0.0 if value is None or not math.isfinite(float(value)) else float(value)
            out.append(_float32((value - mean) / scale))
        return out

    def genuine_probability(self, features):
        x = self.vector(features)
        total = 0.0
        for tree in self.trees:
            node = 0
            left, right = tree["left"], tree["right"]
            while left[node] != -1:
                node = left[node] if x[tree["feature"][node]] <= tree["threshold"][node] \
                    else right[node]
            total += tree["genuine"][node]
        return total / len(self.trees)

    def score(self, features):
        return 1.0 - self.genuine_probability(features)

    def usable(self, features):
        """Whether a window has enough activity for this model."""
        if self.modality == "mouse":
            return (features.get("stroke_count") or 0) >= self.min_strokes
        return (features.get("typing_rate_keystrokes_per_minute") or 0) > 0
