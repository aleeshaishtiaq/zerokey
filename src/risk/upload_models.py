"""Upload exported risk models to the API database.

Usage (from the repo root, with DATABASE_URL in .env or the environment):
    python -m src.risk.upload_models --models data/processed/models/api/v9

Each ``<user>__<modality>.json`` made by ``forest_export`` replaces that
user's model for that modality in the ``risk_models`` table. The API picks
up new models on the next request.
"""

import argparse
import json
from pathlib import Path

from src.api import settings  # noqa: F401  (loads .env)
from src.data.risk_store import DatabaseRiskStore


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--models", type=Path, required=True)
    args = parser.parse_args(argv)
    store = DatabaseRiskStore()
    paths = sorted(args.models.glob("*.json"))
    if not paths:
        raise SystemExit(f"no model files in {args.models}")
    for path in paths:
        exported = json.loads(path.read_text(encoding="utf-8"))
        store.put_model(exported)
        print(f"uploaded {exported['modality']} model for {exported['user_id']}")


if __name__ == "__main__":
    main()
