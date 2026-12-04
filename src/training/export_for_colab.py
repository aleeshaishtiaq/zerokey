"""Write an anonymised copy of the training windows for the Colab notebook.

Usage (from the repo root):
    python -m src.training.export_for_colab --output data/processed/zerokey_colab_data.zip

One CSV per source, modality and split with only: subject code (L01, L02,
... for live; the UB subject number), session number, window index and the
feature values. Google account IDs, device IDs and IP addresses are not
written, so the zip can be uploaded to Google Drive for
``notebooks/bert_finetune.ipynb``.
"""

import argparse
import csv
import io
import json
import zipfile
from pathlib import Path

from src.training.data import DEFAULT_DATA_DIR, FEATURE_SETS, read_windows, window_file

SPLITS = ("train", "calibration", "test")


def all_features(modality):
    names = []
    for columns in FEATURE_SETS[modality].values():
        names.extend(c for c in columns if c not in names)
    return names


def export(data_dir, output):
    output.parent.mkdir(parents=True, exist_ok=True)
    counts = {}
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("feature_sets.json", json.dumps(
            {m: {k: list(v) for k, v in sets.items()} for m, sets in FEATURE_SETS.items()},
            indent=2))
        for source in ("live", "ub"):
            for modality in FEATURE_SETS:
                features = all_features(modality)
                for split in SPLITS:
                    path = window_file(data_dir, source, modality, split)
                    if not path.exists():
                        continue
                    buffer = io.StringIO()
                    writer = csv.writer(buffer)
                    writer.writerow(["subject", "session", "window_index"] + features)
                    rows = read_windows(path)
                    for row in rows:
                        values = row[f"{modality}_features"]
                        writer.writerow([row["subject_id"], row["session"], row["window_index"]]
                                        + [values.get(name, 0.0) for name in features])
                    archive.writestr(f"{source}_{modality}_{split}.csv", buffer.getvalue())
                    counts[f"{source}_{modality}_{split}"] = len(rows)
    return counts


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR)
    parser.add_argument("--output", type=Path,
                        default=Path("data") / "processed" / "zerokey_colab_data.zip")
    args = parser.parse_args(argv)
    print(json.dumps(export(args.data_dir, args.output), indent=2))


if __name__ == "__main__":
    main()
