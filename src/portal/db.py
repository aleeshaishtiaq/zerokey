"""Database access for the TCL Portal (shares ``DATABASE_URL`` with the telemetry API)."""

import threading
from contextlib import contextmanager
from typing import Iterator

from fastapi import HTTPException
from sqlalchemy import inspect
from sqlalchemy.exc import ProgrammingError
from sqlalchemy.orm import Session

from ..data.database import database_configured, get_database_url, get_engine
from .models import PortalBase

_ready: set[str] = set()
_ready_lock = threading.Lock()


def ensure_tables(database_url: str | None = None) -> None:
    url = get_database_url(database_url)
    if url in _ready:
        return
    with _ready_lock:
        if url not in _ready:
            engine = get_engine(url)
            # One query to list the tables; create only when some are missing.
            # (A full create_all checks every table separately, which is slow on
            # a serverless function far from the database.)
            existing = set(inspect(engine).get_table_names())
            if not set(PortalBase.metadata.tables) <= existing:
                try:
                    PortalBase.metadata.create_all(engine)
                except ProgrammingError:
                    # Another request created them at the same moment.
                    PortalBase.metadata.create_all(engine)
            _ready.add(url)


@contextmanager
def open_session(database_url: str | None = None) -> Iterator[Session]:
    if database_url is None and not database_configured():
        raise HTTPException(
            status_code=503,
            detail="DATABASE_URL is not configured on the server, so the portal has no data.",
        )
    ensure_tables(database_url)
    session = Session(get_engine(database_url), expire_on_commit=False)
    try:
        yield session
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
