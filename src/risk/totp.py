"""Time-based one-time codes (TOTP, RFC 6238) for the risk step-up.

The 6-digit code of an authenticator app (Google Authenticator, Microsoft
Authenticator, ...) is checked here with the standard library only, so the
step-up does not depend on a paid identity-provider feature. In an enterprise
the same step-up would call the company's MFA (Okta, Entra or Auth0 MFA).

- ``generate_secret`` makes a new random secret (base32, as the apps expect).
- ``verify`` accepts the code of the current 30-second step or one step
  before / after (clock drift) and returns the matched step. A step at or
  before ``last_step`` is refused, so every code works only once.
- ``encrypt_secret`` / ``decrypt_secret`` protect the stored secret with the
  key in the ``TOTP_ENCRYPTION_KEY`` environment variable (Fernet: AES with
  an HMAC, from the ``cryptography`` package that PyJWT[crypto] installs).
"""

import base64
import hashlib
import hmac
import os
import secrets
import struct
import time
from urllib.parse import quote, urlencode

STEP_SECONDS = 30
DIGITS = 6
ISSUER = "ZeroKey"
KEY_ENV = "TOTP_ENCRYPTION_KEY"


class TotpConfigError(RuntimeError):
    """The encryption key is missing or invalid."""


def generate_secret(num_bytes: int = 20) -> str:
    """Random secret in base32 without padding (160 bits, like most apps)."""
    return base64.b32encode(secrets.token_bytes(num_bytes)).decode("ascii").rstrip("=")


def _secret_bytes(secret_b32: str) -> bytes:
    cleaned = secret_b32.replace(" ", "").upper()
    return base64.b32decode(cleaned + "=" * (-len(cleaned) % 8))


def hotp(key: bytes, counter: int, digits: int = DIGITS, digest=hashlib.sha1) -> str:
    """HOTP (RFC 4226): HMAC of the counter, dynamic truncation."""
    mac = hmac.new(key, struct.pack(">Q", counter), digest).digest()
    offset = mac[-1] & 0x0F
    number = struct.unpack(">I", mac[offset:offset + 4])[0] & 0x7FFFFFFF
    return str(number % (10 ** digits)).zfill(digits)


def time_step(unix_time: float, step: int = STEP_SECONDS) -> int:
    return int(unix_time // step)


def code_at(secret_b32: str, unix_time: float, digits: int = DIGITS) -> str:
    """The code an authenticator app shows at ``unix_time``."""
    return hotp(_secret_bytes(secret_b32), time_step(unix_time), digits)


def verify(secret_b32: str, code: str, unix_time: float | None = None,
           last_step: int | None = None, drift_steps: int = 1) -> int | None:
    """Return the time step the code belongs to, or None when it is wrong.

    Only steps after ``last_step`` count, so a code that was already used
    (or an older one) is refused.
    """
    code = (code or "").strip()
    if len(code) != DIGITS or not code.isdigit():
        return None
    now = time.time() if unix_time is None else unix_time
    key = _secret_bytes(secret_b32)
    current = time_step(now)
    for step in range(current - drift_steps, current + drift_steps + 1):
        if last_step is not None and step <= last_step:
            continue
        if hmac.compare_digest(hotp(key, step), code):
            return step
    return None


def setup_key(secret_b32: str) -> str:
    """The secret in groups of four, as typed into "Enter a setup key"."""
    return " ".join(secret_b32[i:i + 4] for i in range(0, len(secret_b32), 4))


def otpauth_uri(secret_b32: str, account: str, issuer: str = ISSUER) -> str:
    """``otpauth://`` link (the content of an authenticator QR code)."""
    label = quote(f"{issuer}:{account}", safe="")
    query = urlencode({"secret": secret_b32, "issuer": issuer, "algorithm": "SHA1",
                       "digits": DIGITS, "period": STEP_SECONDS})
    return f"otpauth://totp/{label}?{query}"


def new_encryption_key() -> str:
    from cryptography.fernet import Fernet

    return Fernet.generate_key().decode("ascii")


def _fernet(key: str | None = None):
    from cryptography.fernet import Fernet

    key = (key if key is not None else os.getenv(KEY_ENV, "")).strip()
    if not key:
        raise TotpConfigError(f"{KEY_ENV} is not set.")
    try:
        return Fernet(key.encode("ascii"))
    except (ValueError, TypeError) as error:
        raise TotpConfigError(f"{KEY_ENV} is not a valid key.") from error


def encrypt_secret(secret_b32: str, key: str | None = None) -> str:
    return _fernet(key).encrypt(secret_b32.encode("ascii")).decode("ascii")


def decrypt_secret(token: str, key: str | None = None) -> str:
    from cryptography.fernet import InvalidToken

    try:
        return _fernet(key).decrypt(token.encode("ascii")).decode("ascii")
    except InvalidToken as error:
        raise TotpConfigError(
            f"The stored secret does not match {KEY_ENV} (was the key changed?).") from error
