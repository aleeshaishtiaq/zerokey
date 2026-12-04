"""Database tables and store for the risk service.

Tables (created on first use, like ``telemetry_records``):
    risk_models    the exported model JSON per user and modality
    risk_sessions  the risk agent state of every live session
    risk_events    one row per decision or state change (for the dashboard)
    risk_totp      each member's step-up secret (encrypted) and last used step
    risk_account_locks  accounts locked after a session became CRITICAL; every
                   API route refuses a locked account (``src/api/auth.py``)
                   until the member enters an authenticator code
"""

import json
import logging
import os
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from sqlalchemy import (
    BigInteger, DateTime, Float, Identity, Integer, String, Text, Uuid, or_, select, update,
)
from sqlalchemy.orm import Mapped, Session, mapped_column

from .database import Base, database_configured, get_engine

LOGGER = logging.getLogger(__name__)


class RiskModelRecord(Base):
    __tablename__ = "risk_models"

    user_id: Mapped[str] = mapped_column(Text, primary_key=True)
    modality: Mapped[str] = mapped_column(String(16), primary_key=True)
    model_json: Mapped[str] = mapped_column(Text, nullable=False)
    data_version: Mapped[str | None] = mapped_column(Text, nullable=True)
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class RiskSessionRecord(Base):
    __tablename__ = "risk_sessions"

    session_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), primary_key=True)
    user_id: Mapped[str] = mapped_column(Text, nullable=False)
    risk_state: Mapped[str] = mapped_column(String(16), nullable=False)
    state_json: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class RiskEventRecord(Base):
    __tablename__ = "risk_events"

    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"), Identity(), primary_key=True)
    session_id: Mapped[UUID] = mapped_column(Uuid(as_uuid=True), nullable=False, index=True)
    user_id: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    risk_state: Mapped[str] = mapped_column(String(16), nullable=False)
    action: Mapped[str] = mapped_column(String(32), nullable=False)
    modality: Mapped[str | None] = mapped_column(String(16), nullable=True)
    window_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    decision_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    confidence_genuine: Mapped[float | None] = mapped_column(Float, nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)


class RiskTotpRecord(Base):
    __tablename__ = "risk_totp"

    user_id: Mapped[str] = mapped_column(Text, primary_key=True)
    secret_encrypted: Mapped[str] = mapped_column(Text, nullable=False)
    last_step: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    enrolled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    # Wrong codes of this account across all sessions, counted per time window.
    failure_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    failure_window_start: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True)


class RiskAccountLockRecord(Base):
    __tablename__ = "risk_account_locks"

    user_id: Mapped[str] = mapped_column(Text, primary_key=True)
    locked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    session_id: Mapped[str | None] = mapped_column(Text, nullable=True)


def _aware(moment):
    return moment if moment is None or moment.tzinfo else moment.replace(tzinfo=timezone.utc)


class DatabaseRiskStore:
    """Store for ``RiskService`` backed by the API database."""

    def __init__(self, database_url: str | None = None):
        self.database_url = database_url
        Base.metadata.create_all(get_engine(database_url), tables=[
            RiskModelRecord.__table__, RiskSessionRecord.__table__, RiskEventRecord.__table__,
            RiskTotpRecord.__table__, RiskAccountLockRecord.__table__])

    def _session(self):
        return Session(get_engine(self.database_url))

    def get_model_versions(self, user_id: str) -> dict[str, str]:
        """{modality: upload time} of the user's models (cheap, no model JSON)."""
        with self._session() as session:
            rows = session.execute(
                select(RiskModelRecord.modality, RiskModelRecord.uploaded_at)
                .where(RiskModelRecord.user_id == user_id)).all()
            return {modality: _aware(uploaded).isoformat() for modality, uploaded in rows}

    def get_model(self, user_id: str, modality: str) -> dict[str, Any]:
        with self._session() as session:
            row = session.get(RiskModelRecord, (user_id, modality))
            return json.loads(row.model_json)

    def put_model(self, exported: dict[str, Any]) -> None:
        with self._session() as session:
            row = session.get(RiskModelRecord, (exported["user_id"], exported["modality"]))
            if row is None:
                row = RiskModelRecord(user_id=exported["user_id"], modality=exported["modality"])
                session.add(row)
            row.model_json = json.dumps(exported, separators=(",", ":"))
            row.data_version = exported.get("data_version")
            row.uploaded_at = datetime.now(timezone.utc)
            session.commit()

    def load_session(self, session_id) -> dict[str, Any] | None:
        with self._session() as session:
            row = session.get(RiskSessionRecord, UUID(str(session_id)))
            return json.loads(row.state_json) if row else None

    def save_session(self, session_id, user_id, state: dict[str, Any], level: str,
                     now: datetime) -> None:
        with self._session() as session:
            row = session.get(RiskSessionRecord, UUID(str(session_id)))
            if row is None:
                row = RiskSessionRecord(session_id=UUID(str(session_id)), user_id=user_id)
                session.add(row)
            row.state_json = json.dumps(state)
            row.risk_state = level
            row.updated_at = now
            session.commit()

    def add_event(self, session_id, user_id, now: datetime, result: dict[str, Any]) -> None:
        with self._session() as session:
            session.add(RiskEventRecord(
                session_id=UUID(str(session_id)), user_id=user_id, created_at=now,
                risk_state=result["risk_state"], action=result["action"],
                modality=result.get("modality"), window_score=result.get("window_score"),
                decision_score=result.get("decision_score"),
                confidence_genuine=result.get("confidence_genuine"), note=result.get("note"),
            ))
            session.commit()

    def list_sessions(self, limit: int = 20) -> list[dict[str, Any]]:
        with self._session() as session:
            rows = session.scalars(select(RiskSessionRecord)
                                   .order_by(RiskSessionRecord.updated_at.desc()).limit(limit)).all()
            return [{"session_id": str(r.session_id), "user_id": r.user_id,
                     "risk_state": r.risk_state, "updated_at": _aware(r.updated_at).isoformat()}
                    for r in rows]

    def list_events(self, session_id=None, limit: int = 100) -> list[dict[str, Any]]:
        with self._session() as session:
            query = select(RiskEventRecord).order_by(RiskEventRecord.id.desc()).limit(limit)
            if session_id is not None:
                query = query.where(RiskEventRecord.session_id == UUID(str(session_id)))
            return [{
                "session_id": str(r.session_id), "user_id": r.user_id,
                "created_at": _aware(r.created_at).isoformat(), "risk_state": r.risk_state,
                "action": r.action, "modality": r.modality, "window_score": r.window_score,
                "decision_score": r.decision_score,
                "confidence_genuine": r.confidence_genuine, "note": r.note,
            } for r in session.scalars(query).all()]

    def get_totp(self, user_id: str) -> dict[str, Any] | None:
        with self._session() as session:
            row = session.get(RiskTotpRecord, user_id)
            if row is None:
                return None
            return {"secret_encrypted": row.secret_encrypted, "last_step": row.last_step,
                    "failure_count": row.failure_count or 0,
                    "failure_window_start": _aware(row.failure_window_start)}

    def put_totp(self, user_id: str, secret_encrypted: str) -> None:
        """Enrol (or re-enrol) a member; a new secret starts with no used step."""
        with self._session() as session:
            row = session.get(RiskTotpRecord, user_id)
            if row is None:
                row = RiskTotpRecord(user_id=user_id)
                session.add(row)
            row.secret_encrypted = secret_encrypted
            row.last_step = None
            row.enrolled_at = datetime.now(timezone.utc)
            row.failure_count = 0
            row.failure_window_start = None
            session.commit()

    def use_totp_step(self, user_id: str, step: int) -> bool:
        """Mark a time step as used; False if it (or a later one) was used already.

        One UPDATE with the condition in the WHERE clause, so two requests with
        the same code cannot both pass.
        """
        with self._session() as session:
            result = session.execute(
                update(RiskTotpRecord)
                .where(RiskTotpRecord.user_id == user_id)
                .where(or_(RiskTotpRecord.last_step.is_(None), RiskTotpRecord.last_step < step))
                .values(last_step=step))
            session.commit()
            return result.rowcount == 1

    def add_totp_failure(self, user_id: str, now: datetime, window: timedelta) -> int:
        """Count a wrong code for the account; returns the count in the current window."""
        with self._session() as session:
            row = session.get(RiskTotpRecord, user_id, with_for_update=True)
            start = _aware(row.failure_window_start)
            if start is None or now - start >= window:
                row.failure_window_start, row.failure_count = now, 1
            else:
                row.failure_count = (row.failure_count or 0) + 1
            session.commit()
            return row.failure_count

    def lock_account(self, user_id: str, now: datetime, reason: str | None = None,
                     session_id=None) -> None:
        """Lock the account (kept as it is when already locked)."""
        with self._session() as session:
            if session.get(RiskAccountLockRecord, user_id) is None:
                session.add(RiskAccountLockRecord(
                    user_id=user_id, locked_at=now, reason=reason,
                    session_id=str(session_id) if session_id else None))
                session.commit()
        _remember_lock(user_id, True, self.database_url)

    def get_account_lock(self, user_id: str) -> dict[str, Any] | None:
        with self._session() as session:
            row = session.get(RiskAccountLockRecord, user_id)
            return _lock_dict(row) if row else None

    def unlock_account(self, user_id: str) -> bool:
        with self._session() as session:
            row = session.get(RiskAccountLockRecord, user_id)
            if row is not None:
                session.delete(row)
                session.commit()
        _remember_lock(user_id, False, self.database_url)
        return row is not None

    def list_account_locks(self) -> list[dict[str, Any]]:
        with self._session() as session:
            rows = session.scalars(select(RiskAccountLockRecord)
                                   .order_by(RiskAccountLockRecord.locked_at.desc())).all()
            return [_lock_dict(row) for row in rows]


def _lock_dict(row) -> dict[str, Any]:
    return {"user_id": row.user_id, "locked_at": _aware(row.locked_at).isoformat(),
            "reason": row.reason, "session_id": row.session_id}


# Fast "is this account locked?" for every authenticated request. The answer is
# cached for a few seconds per process; locking or unlocking in this process
# updates the cache at once.
_LOCK_CACHE_SECONDS = 10.0
_lock_cache: dict[tuple[str, str], tuple[float, bool]] = {}
_lock_cache_guard = threading.Lock()
_lock_table_ready: set[str] = set()


def _lock_key(user_id: str, database_url: str | None) -> tuple[str, str]:
    url = database_url if database_url is not None else os.getenv("DATABASE_URL", "")
    return (url.strip(), user_id)


def _remember_lock(user_id: str, locked: bool, database_url: str | None = None) -> None:
    with _lock_cache_guard:
        _lock_cache[_lock_key(user_id, database_url)] = (
            time.monotonic() + _LOCK_CACHE_SECONDS, locked)


def clear_lock_cache() -> None:
    with _lock_cache_guard:
        _lock_cache.clear()


def is_account_locked(user_id: str, database_url: str | None = None) -> bool:
    """True when ZeroKey locked the account. No database configured: never locked."""
    if not database_configured(database_url):
        return False
    with _lock_cache_guard:
        cached = _lock_cache.get(_lock_key(user_id, database_url))
    if cached and cached[0] > time.monotonic():
        return cached[1]
    try:
        engine = get_engine(database_url)
        if str(engine.url) not in _lock_table_ready:
            RiskAccountLockRecord.__table__.create(engine, checkfirst=True)
            _lock_table_ready.add(str(engine.url))
        with Session(engine) as session:
            locked = session.get(RiskAccountLockRecord, user_id) is not None
    except Exception:  # noqa: BLE001 - a database hiccup must not lock everyone out
        LOGGER.exception("Could not read the account lock of %s.", user_id)
        return False
    _remember_lock(user_id, locked, database_url)
    return locked
