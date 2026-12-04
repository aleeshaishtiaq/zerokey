"""Set up a member's authenticator app for the risk step-up (TOTP).

Usage (from the repo root, with DATABASE_URL and TOTP_ENCRYPTION_KEY in .env):
    python -m src.risk.enroll_totp --new-key
        prints a new TOTP_ENCRYPTION_KEY (once for the whole team; put the
        same value in .env and in the Vercel API project)
    python -m src.risk.enroll_totp --user "google-oauth2|1093..."
        makes the member's secret, stores it encrypted in ``risk_totp`` and
        prints the setup key for the authenticator app
    python -m src.risk.enroll_totp --user "google-oauth2|1093..." --replace
        gives the member a new secret (the old app entry stops working)

The member adds the key in Google Authenticator (or any TOTP app):
"+" -> "Enter a setup key" -> account name "ZeroKey", the key, "Time based".
Show the key only to that member; it is not printed again.
"""

import argparse
import sys

from src.api import settings  # noqa: F401  (loads .env)
from src.data.risk_store import DatabaseRiskStore
from src.risk.totp import (
    TotpConfigError, encrypt_secret, generate_secret, new_encryption_key, otpauth_uri, setup_key,
)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--user", help="Auth0 user ID of the member (the token's 'sub')")
    group.add_argument("--new-key", action="store_true",
                       help="print a new TOTP_ENCRYPTION_KEY and stop")
    parser.add_argument("--replace", action="store_true",
                        help="replace the member's existing secret")
    args = parser.parse_args(argv)

    if args.new_key:
        print(f"TOTP_ENCRYPTION_KEY={new_encryption_key()}")
        print("Put this same line in .env and in the Vercel API project "
              "(Settings -> Environment Variables), then redeploy.")
        return

    user_id = args.user.strip()
    if "|" not in user_id:
        raise SystemExit("--user must be the Auth0 user ID, e.g. google-oauth2|1093...")
    store = DatabaseRiskStore()
    if store.get_totp(user_id) is not None and not args.replace:
        raise SystemExit(f"{user_id} already has an authenticator; use --replace for a new one.")

    secret = generate_secret()
    try:
        encrypted = encrypt_secret(secret)
    except TotpConfigError as error:
        raise SystemExit(f"{error} Run: python -m src.risk.enroll_totp --new-key") from error
    store.put_totp(user_id, encrypted)

    print(f"Authenticator set up for {user_id}")
    print()
    print("Google Authenticator: + -> Enter a setup key")
    print("  Account name: ZeroKey")
    print(f"  Your key:     {setup_key(secret)}")
    print("  Type of key:  Time based")
    print()
    print(f"Or as a link / QR code content: {otpauth_uri(secret, user_id)}")
    sys.stdout.flush()


if __name__ == "__main__":
    main()
