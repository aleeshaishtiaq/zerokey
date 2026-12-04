"""Admin tool: list or unlock accounts that ZeroKey locked after a CRITICAL session.

Usage (from the repo root, with DATABASE_URL in .env):
    python -m src.risk.unlock_account --list
    python -m src.risk.unlock_account --user "google-oauth2|1093..."

Members normally unlock themselves with their authenticator code on the
portal; use this only when that is not possible (lost phone, not enrolled)
and after checking with the member that it was really them.
"""

import argparse

from src.api import settings  # noqa: F401  (loads .env)
from src.data.risk_store import DatabaseRiskStore


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--list", action="store_true", help="show the locked accounts")
    group.add_argument("--user", help="Auth0 user ID to unlock")
    args = parser.parse_args(argv)

    store = DatabaseRiskStore()
    if args.list:
        locks = store.list_account_locks()
        if not locks:
            print("No locked accounts.")
        for lock in locks:
            print(f"{lock['user_id']}  locked {lock['locked_at']}  ({lock['reason'] or 'no reason'})")
        return

    if store.unlock_account(args.user.strip()):
        print(f"Unlocked {args.user.strip()}.")
    else:
        print(f"{args.user.strip()} was not locked.")


if __name__ == "__main__":
    main()
