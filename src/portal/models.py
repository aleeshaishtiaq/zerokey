"""Database tables for the TCL Portal.

The tables live on their own metadata (``PortalBase``) so they never mix with the
telemetry and risk tables. They are created on first use, the same way the
telemetry table is, so no separate migration step is needed for a fresh
database. ``python -m src.portal.seed`` creates them and fills sample data.
"""

from datetime import date, datetime, timezone
from decimal import Decimal

from sqlalchemy import (
    BigInteger, Boolean, Date, DateTime, ForeignKey, Identity, Integer, Numeric, String, Text,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

ID_TYPE = BigInteger().with_variant(Integer, "sqlite")
MONEY = Numeric(12, 2)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class PortalBase(DeclarativeBase):
    pass


def _pk():
    return mapped_column(ID_TYPE, Identity(), primary_key=True)


def _fk(target: str, nullable: bool = True, ondelete: str = "SET NULL"):
    return mapped_column(
        ID_TYPE, ForeignKey(target, ondelete=ondelete), nullable=nullable, index=True)


def _created():
    return mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)


class Admin(PortalBase):
    __tablename__ = "portal_admins"

    id: Mapped[int] = _pk()
    sub: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False, default="Administrator")
    email: Mapped[str | None] = mapped_column(String(160), nullable=True)
    role: Mapped[str] = mapped_column(String(24), nullable=False, default="viewer")
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = _created()


class Area(PortalBase):
    __tablename__ = "portal_areas"
    __table_args__ = (UniqueConstraint("name", "city", name="uq_portal_area_city"),)

    id: Mapped[int] = _pk()
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    city: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    created_at: Mapped[datetime] = _created()


class Package(PortalBase):
    __tablename__ = "portal_packages"

    id: Mapped[int] = _pk()
    name: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    speed_mbps: Mapped[int] = mapped_column(Integer, nullable=False)
    data_limit_gb: Mapped[int | None] = mapped_column(Integer, nullable=True)
    fup_speed_mbps: Mapped[int | None] = mapped_column(Integer, nullable=True)
    price: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    validity_days: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="active")
    created_at: Mapped[datetime] = _created()


class Reseller(PortalBase):
    __tablename__ = "portal_resellers"

    id: Mapped[int] = _pk()
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    company: Mapped[str | None] = mapped_column(String(120), nullable=True)
    mobile: Mapped[str] = mapped_column(String(16), nullable=False)
    email: Mapped[str | None] = mapped_column(String(160), nullable=True)
    area_id: Mapped[int | None] = _fk("portal_areas.id")
    commission_pct: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False, default=0)
    balance: Mapped[Decimal] = mapped_column(MONEY, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="active")
    created_at: Mapped[datetime] = _created()


class Customer(PortalBase):
    __tablename__ = "portal_customers"

    id: Mapped[int] = _pk()
    account_no: Mapped[str] = mapped_column(String(20), unique=True, nullable=False)
    full_name: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    father_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    cnic: Mapped[str] = mapped_column(String(15), unique=True, nullable=False)
    mobile: Mapped[str] = mapped_column(String(12), nullable=False, index=True)
    alt_mobile: Mapped[str | None] = mapped_column(String(12), nullable=True)
    email: Mapped[str | None] = mapped_column(String(160), nullable=True)
    address: Mapped[str] = mapped_column(Text, nullable=False)
    city: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    area_id: Mapped[int | None] = _fk("portal_areas.id")
    gps_lat: Mapped[float | None] = mapped_column(Numeric(9, 6), nullable=True)
    gps_lng: Mapped[float | None] = mapped_column(Numeric(9, 6), nullable=True)
    connection_type: Mapped[str] = mapped_column(String(16), nullable=False, default="fiber")
    package_id: Mapped[int | None] = _fk("portal_packages.id")
    reseller_id: Mapped[int | None] = _fk("portal_resellers.id")
    pppoe_username: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    pppoe_password_hash: Mapped[str] = mapped_column(String(80), nullable=False)
    static_ip: Mapped[str | None] = mapped_column(String(15), nullable=True)
    mac_address: Mapped[str | None] = mapped_column(String(17), nullable=True)
    onu_serial: Mapped[str | None] = mapped_column(String(40), nullable=True)
    router_model: Mapped[str | None] = mapped_column(String(60), nullable=True)
    installation_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    billing_day: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending", index=True)
    balance: Mapped[Decimal] = mapped_column(MONEY, nullable=False, default=0)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now)


class CustomerNote(PortalBase):
    __tablename__ = "portal_customer_notes"

    id: Mapped[int] = _pk()
    customer_id: Mapped[int] = _fk("portal_customers.id", False, "CASCADE")
    body: Mapped[str] = mapped_column(Text, nullable=False)
    author: Mapped[str] = mapped_column(String(120), nullable=False)
    created_at: Mapped[datetime] = _created()


class ConnectionSession(PortalBase):
    __tablename__ = "portal_sessions"

    id: Mapped[int] = _pk()
    customer_id: Mapped[int] = _fk("portal_customers.id", False, "CASCADE")
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ip_address: Mapped[str | None] = mapped_column(String(15), nullable=True)
    nas_name: Mapped[str | None] = mapped_column(String(60), nullable=True)
    download_mb: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    upload_mb: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="active")


class UsageDaily(PortalBase):
    __tablename__ = "portal_usage_daily"
    __table_args__ = (UniqueConstraint("customer_id", "day", name="uq_portal_usage_day"),)

    id: Mapped[int] = _pk()
    customer_id: Mapped[int] = _fk("portal_customers.id", False, "CASCADE")
    day: Mapped[date] = mapped_column(Date, nullable=False)
    download_mb: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    upload_mb: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)


class Invoice(PortalBase):
    __tablename__ = "portal_invoices"

    id: Mapped[int] = _pk()
    invoice_no: Mapped[str] = mapped_column(String(24), unique=True, nullable=False)
    customer_id: Mapped[int] = _fk("portal_customers.id", False, "CASCADE")
    description: Mapped[str] = mapped_column(String(200), nullable=False)
    period_start: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    period_end: Mapped[date | None] = mapped_column(Date, nullable=True)
    issue_date: Mapped[date] = mapped_column(Date, nullable=False)
    due_date: Mapped[date] = mapped_column(Date, nullable=False)
    amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    discount: Mapped[Decimal] = mapped_column(MONEY, nullable=False, default=0)
    tax: Mapped[Decimal] = mapped_column(MONEY, nullable=False, default=0)
    late_fee: Mapped[Decimal] = mapped_column(MONEY, nullable=False, default=0)
    total: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    paid: Mapped[Decimal] = mapped_column(MONEY, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="unpaid", index=True)
    created_at: Mapped[datetime] = _created()


class Payment(PortalBase):
    __tablename__ = "portal_payments"

    id: Mapped[int] = _pk()
    receipt_no: Mapped[str] = mapped_column(String(24), unique=True, nullable=False)
    customer_id: Mapped[int] = _fk("portal_customers.id", False, "CASCADE")
    invoice_id: Mapped[int | None] = _fk("portal_invoices.id")
    amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    method: Mapped[str] = mapped_column(String(20), nullable=False)
    reference: Mapped[str | None] = mapped_column(String(60), nullable=True)
    received_at: Mapped[datetime] = _created()
    received_by: Mapped[str] = mapped_column(String(120), nullable=False)


class Adjustment(PortalBase):
    __tablename__ = "portal_adjustments"

    id: Mapped[int] = _pk()
    customer_id: Mapped[int] = _fk("portal_customers.id", False, "CASCADE")
    kind: Mapped[str] = mapped_column(String(12), nullable=False)
    amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    reason: Mapped[str] = mapped_column(String(200), nullable=False)
    created_by: Mapped[str] = mapped_column(String(120), nullable=False)
    created_at: Mapped[datetime] = _created()


class Refund(PortalBase):
    __tablename__ = "portal_refunds"

    id: Mapped[int] = _pk()
    customer_id: Mapped[int] = _fk("portal_customers.id", False, "CASCADE")
    payment_id: Mapped[int] = _fk("portal_payments.id", False, "CASCADE")
    amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    method: Mapped[str] = mapped_column(String(20), nullable=False)
    reason: Mapped[str] = mapped_column(String(200), nullable=False)
    created_by: Mapped[str] = mapped_column(String(120), nullable=False)
    created_at: Mapped[datetime] = _created()


class Technician(PortalBase):
    __tablename__ = "portal_technicians"

    id: Mapped[int] = _pk()
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    mobile: Mapped[str] = mapped_column(String(12), nullable=False)
    area_id: Mapped[int | None] = _fk("portal_areas.id")
    skills: Mapped[str | None] = mapped_column(String(200), nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="available")
    created_at: Mapped[datetime] = _created()


class Ticket(PortalBase):
    __tablename__ = "portal_tickets"

    id: Mapped[int] = _pk()
    ticket_no: Mapped[str] = mapped_column(String(20), unique=True, nullable=False)
    customer_id: Mapped[int | None] = _fk("portal_customers.id", True, "CASCADE")
    subject: Mapped[str] = mapped_column(String(160), nullable=False)
    category: Mapped[str] = mapped_column(String(20), nullable=False)
    priority: Mapped[str] = mapped_column(String(10), nullable=False, default="medium")
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="open", index=True)
    technician_id: Mapped[int | None] = _fk("portal_technicians.id")
    sla_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now)


class TicketMessage(PortalBase):
    __tablename__ = "portal_ticket_messages"

    id: Mapped[int] = _pk()
    ticket_id: Mapped[int] = _fk("portal_tickets.id", False, "CASCADE")
    author: Mapped[str] = mapped_column(String(120), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    internal: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = _created()


class Job(PortalBase):
    __tablename__ = "portal_jobs"

    id: Mapped[int] = _pk()
    job_no: Mapped[str] = mapped_column(String(20), unique=True, nullable=False)
    customer_id: Mapped[int | None] = _fk("portal_customers.id", True, "CASCADE")
    ticket_id: Mapped[int | None] = _fk("portal_tickets.id")
    technician_id: Mapped[int | None] = _fk("portal_technicians.id")
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    scheduled_for: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="scheduled")
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = _created()


class JobMaterial(PortalBase):
    __tablename__ = "portal_job_materials"

    id: Mapped[int] = _pk()
    job_id: Mapped[int] = _fk("portal_jobs.id", False, "CASCADE")
    item: Mapped[str] = mapped_column(String(80), nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    unit_cost: Mapped[Decimal] = mapped_column(MONEY, nullable=False, default=0)


class Device(PortalBase):
    __tablename__ = "portal_devices"

    id: Mapped[int] = _pk()
    name: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    kind: Mapped[str] = mapped_column(String(12), nullable=False)
    ip_address: Mapped[str] = mapped_column(String(15), nullable=False)
    mac_address: Mapped[str | None] = mapped_column(String(17), nullable=True)
    area_id: Mapped[int | None] = _fk("portal_areas.id")
    vendor: Mapped[str | None] = mapped_column(String(40), nullable=True)
    model: Mapped[str | None] = mapped_column(String(60), nullable=True)
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="online")
    uptime_hours: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    cpu_pct: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    api_key_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = _created()


class Alert(PortalBase):
    __tablename__ = "portal_alerts"

    id: Mapped[int] = _pk()
    device_id: Mapped[int | None] = _fk("portal_devices.id", True, "CASCADE")
    severity: Mapped[str] = mapped_column(String(10), nullable=False)
    message: Mapped[str] = mapped_column(String(200), nullable=False)
    status: Mapped[str] = mapped_column(String(14), nullable=False, default="open", index=True)
    created_at: Mapped[datetime] = _created()
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class IpPool(PortalBase):
    __tablename__ = "portal_ip_pools"

    id: Mapped[int] = _pk()
    name: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    network: Mapped[str] = mapped_column(String(18), nullable=False)
    gateway: Mapped[str] = mapped_column(String(15), nullable=False)
    area_id: Mapped[int | None] = _fk("portal_areas.id")
    used: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = _created()


class ResellerRecharge(PortalBase):
    __tablename__ = "portal_reseller_recharges"

    id: Mapped[int] = _pk()
    reseller_id: Mapped[int] = _fk("portal_resellers.id", False, "CASCADE")
    amount: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    method: Mapped[str] = mapped_column(String(20), nullable=False)
    reference: Mapped[str | None] = mapped_column(String(60), nullable=True)
    created_by: Mapped[str] = mapped_column(String(120), nullable=False)
    created_at: Mapped[datetime] = _created()


class Template(PortalBase):
    __tablename__ = "portal_templates"

    id: Mapped[int] = _pk()
    name: Mapped[str] = mapped_column(String(80), unique=True, nullable=False)
    channel: Mapped[str] = mapped_column(String(8), nullable=False)
    event: Mapped[str] = mapped_column(String(20), nullable=False)
    subject: Mapped[str | None] = mapped_column(String(160), nullable=True)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = _created()


class MessageLog(PortalBase):
    __tablename__ = "portal_message_log"

    id: Mapped[int] = _pk()
    channel: Mapped[str] = mapped_column(String(8), nullable=False)
    recipient: Mapped[str] = mapped_column(String(160), nullable=False)
    customer_id: Mapped[int | None] = _fk("portal_customers.id")
    subject: Mapped[str | None] = mapped_column(String(160), nullable=True)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(10), nullable=False)
    error: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_by: Mapped[str] = mapped_column(String(120), nullable=False)
    created_at: Mapped[datetime] = _created()


class Setting(PortalBase):
    __tablename__ = "portal_settings"

    key: Mapped[str] = mapped_column(String(40), primary_key=True)
    value: Mapped[str] = mapped_column(Text, nullable=False, default="")


class AuditLog(PortalBase):
    __tablename__ = "portal_audit_log"

    id: Mapped[int] = _pk()
    actor: Mapped[str] = mapped_column(String(120), nullable=False)
    action: Mapped[str] = mapped_column(String(40), nullable=False)
    entity: Mapped[str] = mapped_column(String(30), nullable=False)
    entity_id: Mapped[int | None] = mapped_column(ID_TYPE, nullable=True, index=True)
    detail: Mapped[str | None] = mapped_column(String(300), nullable=True)
    created_at: Mapped[datetime] = _created()
