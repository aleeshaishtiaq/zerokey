"""Database tables and store for the risk service.

Tables (created on first use, like ``telemetry_records``):
    risk_models    the exported model JSON per user and modality
    risk_sessions  the risk agent state of every live session
    risk_events    one row per decision or state change (for the dashboard)
"""

import json
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from sqlalchemy import BigInteger, DateTime, Float, Identity, Integer, String, Text, Uuid, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from .database import Base, get_engine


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


def _aware(moment):
    return moment if moment is None or moment.tzinfo else moment.replace(tzinfo=timezone.utc)


class DatabaseRiskStore:
    """Store for ``RiskService`` backed by the API database."""

    def __init__(self, database_url: str | None = None):
        self.database_url = database_url
        Base.metadata.create_all(get_engine(database_url), tables=[
            RiskModelRecord.__table__, RiskSessionRecord.__table__, RiskEventRecord.__table__])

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
