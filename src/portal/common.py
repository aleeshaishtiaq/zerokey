"""Shared helpers: settings, numbering, audit trail, JSON output and list queries."""

from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Iterable

from fastapi import HTTPException
from sqlalchemy import Select, asc, desc, func, or_, select
from sqlalchemy.orm import Session

from .models import AuditLog, PortalBase, Setting

PKT = timezone(timedelta(hours=5), "PKT")
CENT = Decimal("0.01")

DEFAULT_SETTINGS: dict[str, str] = {
    "company_name": "TCL - Telecommunication Company Limited",
    "company_address": "Plot 21, Blue Area, Jinnah Avenue, Islamabad",
    "company_phone": "0300-0000825",
    "company_email": "billing@tcl.com.pk",
    "invoice_prefix": "TCL",
    "tax_pct": "0",
    "late_fee": "200",
    "due_days": "10",
    "suspend_after_days": "15",
    "auto_suspend": "true",
    "auto_reactivate": "true",
    "idle_timeout_minutes": "15",
    "sms_gateway_url": "",
    "sms_api_key": "",
    "smtp_host": "",
    "smtp_port": "587",
    "smtp_user": "",
    "smtp_password": "",
    "smtp_from": "",
    "billing_last_run": "",
}
SECRET_SETTINGS = {"sms_api_key", "smtp_password"}
INTERNAL_SETTINGS = {"billing_last_run"}


def today_pk() -> date:
    return datetime.now(PKT).date()


def money(value: Any) -> Decimal:
    return Decimal(str(value or 0)).quantize(CENT, rounding=ROUND_HALF_UP)


def aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def get_settings(db: Session) -> dict[str, str]:
    values = dict(DEFAULT_SETTINGS)
    for row in db.scalars(select(Setting)):
        values[row.key] = row.value
    return values


def set_setting(db: Session, key: str, value: str) -> None:
    row = db.get(Setting, key)
    if row is None:
        db.add(Setting(key=key, value=value))
    else:
        row.value = value


def setting_bool(values: dict[str, str], key: str) -> bool:
    return str(values.get(key, "")).lower() in {"1", "true", "yes", "on"}


def next_number(db: Session, model, column, prefix: str, width: int = 6) -> str:
    """Return the next ``PREFIX-000123`` number for a table (one row per number)."""
    last = db.scalar(select(func.max(model.id))) or 0
    number = last + 1
    while True:
        candidate = f"{prefix}-{number:0{width}d}"
        if db.scalar(select(model.id).where(column == candidate)) is None:
            return candidate
        number += 1


def audit(db: Session, actor: str, action: str, entity: str, entity_id: int | None,
          detail: str | None = None) -> None:
    db.add(AuditLog(actor=actor, action=action, entity=entity, entity_id=entity_id,
                    detail=(detail or "")[:300] or None))


def plain(value: Any) -> Any:
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, datetime):
        return aware(value).isoformat()
    if isinstance(value, date):
        return value.isoformat()
    return value


def row_dict(row: PortalBase, exclude: Iterable[str] = ()) -> dict[str, Any]:
    skip = set(exclude)
    return {
        column.key: plain(getattr(row, column.key))
        for column in row.__table__.columns
        if column.key not in skip
    }


def get_or_404(db: Session, model, item_id: int, label: str):
    row = db.get(model, item_id)
    if row is None:
        raise HTTPException(status_code=404, detail=f"{label} was not found.")
    return row


def apply_patch(row: PortalBase, values: dict[str, Any]) -> list[str]:
    changed = []
    for key, value in values.items():
        if getattr(row, key) != value:
            setattr(row, key, value)
            changed.append(key)
    return changed


def paginate(
    db: Session,
    query: Select,
    *,
    sort_columns: dict[str, Any],
    sort: str | None,
    default_sort: str,
    page: int,
    page_size: int,
    search: str | None = None,
    search_columns: Iterable[Any] = (),
) -> tuple[list[Any], int]:
    """Server-side search, sort and pagination over a whitelisted set of columns."""
    term = (search or "").strip()[:80]
    if term:
        like = f"%{term.lower()}%"
        query = query.where(or_(*[func.lower(column).like(like) for column in search_columns]))

    total = db.scalar(select(func.count()).select_from(query.order_by(None).subquery())) or 0

    key = (sort or default_sort).strip()
    descending = key.startswith("-")
    key = key.lstrip("-")
    if key not in sort_columns:
        key = default_sort.lstrip("-")
        descending = default_sort.startswith("-")
    column = sort_columns[key]
    query = query.order_by(desc(column) if descending else asc(column))
    tie = sort_columns.get("id")
    if tie is not None and key != "id":
        query = query.order_by(desc(tie))

    page_size = max(1, min(page_size, 100))
    page = max(1, page)
    rows = db.execute(query.limit(page_size).offset((page - 1) * page_size)).all()
    return rows, total


def page_body(items: list[dict], total: int, page: int, page_size: int) -> dict[str, Any]:
    page_size = max(1, min(page_size, 100))
    return {
        "items": items,
        "total": total,
        "page": max(1, page),
        "page_size": page_size,
        "pages": max(1, -(-total // page_size)),
    }
