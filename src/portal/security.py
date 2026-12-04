"""Security helpers for the TCL Portal.

* Passwords (PPPoE) are hashed with bcrypt and shown only once.
* Secrets (SMS key, SMTP password, device API keys) are encrypted with Fernet,
  using ``PORTAL_SECRET_KEY`` from ``.env``. They are never sent back in full.
* Every route needs a verified Auth0 token from an allowlisted subject, an
  active admin row and, for changes, the right role.
* A small per-admin rate limit protects write routes from scripted abuse.

CSRF: the portal sends the Auth0 token in the ``Authorization`` header and
uses no cookies, so a forged cross-site request carries no credentials.
"""

import base64
from datetime import timedelta
import hashlib
import os
import secrets
import string
import threading
import time
from collections import defaultdict, deque
from typing import Annotated, Iterator

import bcrypt
from cryptography.fernet import Fernet, InvalidToken
from fastapi import Depends, HTTPException, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..api.auth import require_authorized_claims
from .db import open_session
from .models import Admin, utc_now

ROLE_ACCESS = {
    "super_admin": {"*"},
    "billing": {"customers", "billing", "notifications", "reports"},
    "support": {"customers", "tickets", "jobs", "notifications"},
    "noc": {"network", "tickets", "jobs", "customers.network"},
    "viewer": set(),
}

_WRITE_LIMIT = 90
_READ_LIMIT = 900
_WINDOW_SECONDS = 60.0
_hits: dict[str, deque] = defaultdict(deque)
_hits_lock = threading.Lock()


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=12)).decode("ascii")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("ascii"))
    except ValueError:
        return False


def generate_password(length: int = 12) -> str:
    alphabet = string.ascii_letters + string.digits
    while True:
        value = "".join(secrets.choice(alphabet) for _ in range(length))
        if any(c.isdigit() for c in value) and any(c.isupper() for c in value):
            return value


def _fernet() -> Fernet:
    key = os.getenv("PORTAL_SECRET_KEY", "").strip()
    if not key:
        # No extra setting needed on the server: derive a stable key from the
        # (secret) DATABASE_URL. Set PORTAL_SECRET_KEY to use a key of your own.
        source = os.getenv("DATABASE_URL", "").strip()
        if not source:
            raise HTTPException(
                status_code=503,
                detail="PORTAL_SECRET_KEY is not set on the server, so secrets cannot be stored.",
            )
        digest = hashlib.sha256(b"tcl-portal-secrets:" + source.encode("utf-8")).digest()
        key = base64.urlsafe_b64encode(digest).decode("ascii")
    try:
        return Fernet(key.encode("ascii"))
    except (ValueError, TypeError) as error:
        raise HTTPException(status_code=503, detail="PORTAL_SECRET_KEY is not valid.") from error


def encrypt_secret(value: str) -> str:
    return _fernet().encrypt(value.encode("utf-8")).decode("ascii")


def decrypt_secret(token: str | None) -> str | None:
    if not token:
        return None
    try:
        return _fernet().decrypt(token.encode("ascii")).decode("utf-8")
    except InvalidToken:
        return None


def mask_cnic(cnic: str | None) -> str | None:
    if not cnic or len(cnic) != 15:
        return cnic
    return f"{cnic[:5]}-*******-{cnic[-1]}"


def mask_secret(present: bool) -> str:
    return "••••••••" if present else ""


def get_db() -> Iterator[Session]:
    with open_session() as session:
        yield session


Db = Annotated[Session, Depends(get_db)]


def _super_admin_subjects() -> set[str]:
    return {
        value.strip()
        for value in os.getenv("PORTAL_SUPER_ADMINS", "").split(",")
        if value.strip()
    }


def current_admin(
    claims: Annotated[dict, Depends(require_authorized_claims)],
    db: Db,
) -> Admin:
    subject = claims["sub"]
    admin = db.scalar(select(Admin).where(Admin.sub == subject))
    if admin is None:
        first = (db.scalar(select(func.count(Admin.id))) or 0) == 0
        default_role = os.getenv("PORTAL_DEFAULT_ROLE", "support").strip() or "support"
        if default_role not in ROLE_ACCESS or default_role == "super_admin":
            default_role = "viewer"
        role = "super_admin" if first or subject in _super_admin_subjects() else default_role
        name = claims.get("name") or claims.get("nickname") or "Administrator"
        admin = Admin(sub=subject, name=str(name)[:120], email=claims.get("email"), role=role,
                      active=True)
        db.add(admin)
    elif subject in _super_admin_subjects() and admin.role != "super_admin":
        admin.role = "super_admin"
    if not admin.active:
        raise HTTPException(status_code=403, detail="This admin account is disabled.")
    now = utc_now()
    seen = admin.last_seen_at
    if seen is not None and seen.tzinfo is None:
        seen = seen.replace(tzinfo=now.tzinfo)
    # Write "last seen" at most every 5 minutes: one database round trip less
    # on almost every request.
    if admin.id is None or seen is None or now - seen > timedelta(minutes=5):
        admin.last_seen_at = now
        db.commit()
    return admin


CurrentAdmin = Annotated[Admin, Depends(current_admin)]


def rate_limit(request: Request, admin: CurrentAdmin) -> None:
    write = request.method not in {"GET", "HEAD", "OPTIONS"}
    limit = _WRITE_LIMIT if write else _READ_LIMIT
    key = f"{admin.sub}:{'w' if write else 'r'}"
    now = time.monotonic()
    with _hits_lock:
        bucket = _hits[key]
        while bucket and now - bucket[0] > _WINDOW_SECONDS:
            bucket.popleft()
        if len(bucket) >= limit:
            raise HTTPException(
                status_code=429,
                detail="Too many requests. Wait a minute and try again.",
                headers={"Retry-After": "60"},
            )
        bucket.append(now)


def reset_rate_limits() -> None:
    with _hits_lock:
        _hits.clear()


def can(admin: Admin, area: str) -> bool:
    allowed = ROLE_ACCESS.get(admin.role, set())
    return "*" in allowed or area in allowed or area.split(".")[0] in allowed


def require(admin: Admin, area: str) -> None:
    if not can(admin, area):
        raise HTTPException(
            status_code=403,
            detail="Your role does not allow this action. Ask a super admin for access.",
        )
