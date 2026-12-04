"""Request bodies for the TCL Portal API, with the same rules the forms use."""

import ipaddress
import re
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

CNIC_RE = re.compile(r"^\d{5}-\d{7}-\d$")
MOBILE_RE = re.compile(r"^03\d{2}-\d{7}$")
EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}$")
IPV4_RE = re.compile(r"^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$")
MAC_RE = re.compile(r"^([0-9A-F]{2}:){5}[0-9A-F]{2}$")
PPPOE_RE = re.compile(r"^[a-z0-9._-]{4,40}$")

CITIES = ("Islamabad", "Rawalpindi", "Lahore", "Karachi")
CUSTOMER_STATUSES = ("pending", "active", "suspended", "terminated")
CONNECTION_TYPES = ("fiber", "wireless", "dsl")
PAYMENT_METHODS = ("cash", "jazzcash", "easypaisa", "bank_transfer", "card")
TICKET_CATEGORIES = (
    "no_internet", "slow_speed", "technical_issue", "repair_request", "team_visit", "billing",
    "hardware", "package_change", "relocation", "disconnection", "other",
)
PRIORITIES = ("low", "medium", "high", "urgent")
TICKET_STATUSES = ("open", "in_progress", "resolved", "closed")
JOB_KINDS = ("installation", "repair", "team_visit", "relocation", "disconnection", "survey")
JOB_STATUSES = ("scheduled", "en_route", "in_progress", "completed", "cancelled")
TECH_STATUSES = ("available", "on_job", "off_duty")
DEVICE_KINDS = ("olt", "router", "switch", "nas", "ap")
DEVICE_STATUSES = ("online", "degraded", "offline")
SEVERITIES = ("info", "warning", "critical")
ALERT_STATUSES = ("open", "acknowledged", "resolved")
TEMPLATE_EVENTS = (
    "welcome", "invoice", "due_reminder", "suspension", "payment", "ticket_update", "custom",
)
ADMIN_ROLES = ("super_admin", "billing", "support", "noc", "viewer")

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=120)]
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
LongText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
Money = Annotated[Decimal, Field(gt=0, le=Decimal("10000000"), max_digits=12, decimal_places=2)]


def _check(pattern: re.Pattern, value: str | None, message: str) -> str | None:
    if value is None:
        return None
    value = value.strip()
    if value == "":
        return None
    if not pattern.fullmatch(value):
        raise ValueError(message)
    return value


def check_cnic(value):
    return _check(CNIC_RE, value, "CNIC must look like 12345-1234567-1")


def check_mobile(value):
    return _check(MOBILE_RE, value, "Mobile number must look like 0300-1234567")


def check_email(value):
    return _check(EMAIL_RE, value, "Enter a valid email address")


def check_ipv4(value):
    return _check(IPV4_RE, value, "Enter a valid IPv4 address, for example 10.20.0.15")


def check_mac(value):
    if isinstance(value, str):
        value = value.strip().upper().replace("-", ":")
    return _check(MAC_RE, value, "MAC address must look like AA:BB:CC:DD:EE:FF")


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class AreaIn(Body):
    name: Name
    city: Literal[CITIES]


class AreaPatch(Body):
    name: Name | None = None
    city: Literal[CITIES] | None = None


class PackageIn(Body):
    name: Name
    speed_mbps: int = Field(ge=1, le=10000)
    data_limit_gb: int | None = Field(default=None, ge=1, le=100000)
    fup_speed_mbps: int | None = Field(default=None, ge=1, le=10000)
    price: Money
    validity_days: int = Field(default=30, ge=1, le=365)
    description: str | None = Field(default=None, max_length=500)
    status: Literal["active", "archived"] = "active"


class PackagePatch(Body):
    name: Name | None = None
    speed_mbps: int | None = Field(default=None, ge=1, le=10000)
    data_limit_gb: int | None = Field(default=None, ge=1, le=100000)
    fup_speed_mbps: int | None = Field(default=None, ge=1, le=10000)
    price: Money | None = None
    validity_days: int | None = Field(default=None, ge=1, le=365)
    description: str | None = Field(default=None, max_length=500)
    status: Literal["active", "archived"] | None = None


class CustomerFields(Body):
    father_name: str | None = Field(default=None, max_length=120)
    alt_mobile: str | None = None
    email: str | None = None
    area_id: int | None = Field(default=None, ge=1)
    gps_lat: float | None = Field(default=None, ge=23.5, le=37.2)
    gps_lng: float | None = Field(default=None, ge=60.8, le=77.9)
    reseller_id: int | None = Field(default=None, ge=1)
    static_ip: str | None = None
    mac_address: str | None = None
    onu_serial: str | None = Field(default=None, max_length=40)
    router_model: str | None = Field(default=None, max_length=60)
    installation_date: date | None = None
    billing_day: int = Field(default=1, ge=1, le=28)

    _alt = field_validator("alt_mobile")(classmethod(lambda cls, v: check_mobile(v)))
    _email = field_validator("email")(classmethod(lambda cls, v: check_email(v)))
    _ip = field_validator("static_ip")(classmethod(lambda cls, v: check_ipv4(v)))
    _mac = field_validator("mac_address", mode="before")(classmethod(lambda cls, v: check_mac(v)))


class CustomerIn(CustomerFields):
    full_name: Name
    cnic: str
    mobile: str
    address: Annotated[str, StringConstraints(strip_whitespace=True, min_length=5, max_length=300)]
    city: Literal[CITIES]
    connection_type: Literal[CONNECTION_TYPES] = "fiber"
    package_id: int = Field(ge=1)
    pppoe_username: str
    status: Literal["pending", "active"] = "pending"

    _cnic = field_validator("cnic")(classmethod(lambda cls, v: _required(check_cnic(v), "CNIC")))
    _mobile = field_validator("mobile")(
        classmethod(lambda cls, v: _required(check_mobile(v), "Mobile number")))

    @field_validator("pppoe_username")
    @classmethod
    def _pppoe(cls, value: str) -> str:
        value = value.strip().lower()
        if not PPPOE_RE.fullmatch(value):
            raise ValueError("Use 4-40 lowercase letters, digits, dot, dash or underscore")
        return value


class CustomerPatch(Body):
    full_name: Name | None = None
    father_name: str | None = Field(default=None, max_length=120)
    cnic: str | None = None
    mobile: str | None = None
    alt_mobile: str | None = None
    email: str | None = None
    address: str | None = Field(default=None, min_length=5, max_length=300)
    city: Literal[CITIES] | None = None
    area_id: int | None = Field(default=None, ge=1)
    gps_lat: float | None = Field(default=None, ge=23.5, le=37.2)
    gps_lng: float | None = Field(default=None, ge=60.8, le=77.9)
    connection_type: Literal[CONNECTION_TYPES] | None = None
    reseller_id: int | None = Field(default=None, ge=1)
    static_ip: str | None = None
    mac_address: str | None = None
    onu_serial: str | None = Field(default=None, max_length=40)
    router_model: str | None = Field(default=None, max_length=60)
    installation_date: date | None = None
    billing_day: int | None = Field(default=None, ge=1, le=28)

    _cnic = field_validator("cnic")(classmethod(lambda cls, v: check_cnic(v)))
    _mobile = field_validator("mobile", "alt_mobile")(classmethod(lambda cls, v: check_mobile(v)))
    _email = field_validator("email")(classmethod(lambda cls, v: check_email(v)))
    _ip = field_validator("static_ip")(classmethod(lambda cls, v: check_ipv4(v)))
    _mac = field_validator("mac_address", mode="before")(classmethod(lambda cls, v: check_mac(v)))


def _required(value, label):
    if not value:
        raise ValueError(f"{label} is required")
    return value


class ReasonIn(Body):
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=200)]


class ChangePackageIn(Body):
    package_id: int = Field(ge=1)
    reason: str | None = Field(default=None, max_length=200)


class NoteIn(Body):
    body: LongText


class InvoiceIn(Body):
    customer_id: int = Field(ge=1)
    description: ShortText
    amount: Money
    due_date: date | None = None


class PaymentIn(Body):
    customer_id: int = Field(ge=1)
    amount: Money
    method: Literal[PAYMENT_METHODS]
    reference: str | None = Field(default=None, max_length=60)
    invoice_id: int | None = Field(default=None, ge=1)


class AdjustmentIn(Body):
    customer_id: int = Field(ge=1)
    kind: Literal["discount", "credit", "charge"]
    amount: Money
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=200)]


class RefundIn(Body):
    payment_id: int = Field(ge=1)
    amount: Money
    method: Literal[PAYMENT_METHODS]
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=200)]


class TicketIn(Body):
    customer_id: int | None = Field(default=None, ge=1)
    subject: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=160)]
    category: Literal[TICKET_CATEGORIES]
    priority: Literal[PRIORITIES] = "medium"
    technician_id: int | None = Field(default=None, ge=1)
    message: str | None = Field(default=None, max_length=4000)
    schedule_visit: bool = False
    visit_kind: Literal[
        "repair", "team_visit", "installation", "relocation", "survey", "disconnection",
    ] = "repair"
    visit_at: datetime | None = None


class ConnectionRequestIn(Body):
    full_name: Name
    father_name: str | None = Field(default=None, max_length=120)
    cnic: str
    mobile: str
    email: str | None = None
    address: Annotated[str, StringConstraints(strip_whitespace=True, min_length=5, max_length=300)]
    city: Literal[CITIES]
    area_id: int | None = Field(default=None, ge=1)
    package_id: int = Field(ge=1)
    connection_type: Literal[CONNECTION_TYPES] = "fiber"
    reseller_id: int | None = Field(default=None, ge=1)
    visit_kind: Literal["survey", "installation"] = "survey"
    visit_at: datetime | None = None
    technician_id: int | None = Field(default=None, ge=1)
    notes: str | None = Field(default=None, max_length=2000)

    _cnic = field_validator("cnic")(classmethod(lambda cls, v: _required(check_cnic(v), "CNIC")))
    _mobile = field_validator("mobile")(
        classmethod(lambda cls, v: _required(check_mobile(v), "Mobile number")))
    _email = field_validator("email")(classmethod(lambda cls, v: check_email(v)))


class TicketPatch(Body):
    status: Literal[TICKET_STATUSES] | None = None
    priority: Literal[PRIORITIES] | None = None
    category: Literal[TICKET_CATEGORIES] | None = None
    technician_id: int | None = Field(default=None, ge=0)


class TicketMessageIn(Body):
    body: LongText
    internal: bool = False


class TechnicianIn(Body):
    name: Name
    mobile: str
    area_id: int | None = Field(default=None, ge=1)
    skills: str | None = Field(default=None, max_length=200)
    status: Literal[TECH_STATUSES] = "available"

    _mobile = field_validator("mobile")(
        classmethod(lambda cls, v: _required(check_mobile(v), "Mobile number")))


class TechnicianPatch(Body):
    name: Name | None = None
    mobile: str | None = None
    area_id: int | None = Field(default=None, ge=1)
    skills: str | None = Field(default=None, max_length=200)
    status: Literal[TECH_STATUSES] | None = None

    _mobile = field_validator("mobile")(classmethod(lambda cls, v: check_mobile(v)))


class JobIn(Body):
    customer_id: int | None = Field(default=None, ge=1)
    ticket_id: int | None = Field(default=None, ge=1)
    technician_id: int | None = Field(default=None, ge=1)
    kind: Literal[JOB_KINDS]
    scheduled_for: datetime
    notes: str | None = Field(default=None, max_length=2000)


class JobPatch(Body):
    technician_id: int | None = Field(default=None, ge=0)
    scheduled_for: datetime | None = None
    status: Literal[JOB_STATUSES] | None = None
    notes: str | None = Field(default=None, max_length=2000)


class MaterialIn(Body):
    item: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=80)]
    quantity: int = Field(ge=1, le=10000)
    unit_cost: Decimal = Field(default=Decimal("0"), ge=0, le=Decimal("1000000"), decimal_places=2)


class DeviceIn(Body):
    name: Name
    kind: Literal[DEVICE_KINDS]
    ip_address: str
    mac_address: str | None = None
    area_id: int | None = Field(default=None, ge=1)
    vendor: str | None = Field(default=None, max_length=40)
    model: str | None = Field(default=None, max_length=60)
    status: Literal[DEVICE_STATUSES] = "online"
    api_key: str | None = Field(default=None, max_length=200)

    _ip = field_validator("ip_address")(
        classmethod(lambda cls, v: _required(check_ipv4(v), "IP address")))
    _mac = field_validator("mac_address", mode="before")(classmethod(lambda cls, v: check_mac(v)))


class DevicePatch(Body):
    name: Name | None = None
    kind: Literal[DEVICE_KINDS] | None = None
    ip_address: str | None = None
    mac_address: str | None = None
    area_id: int | None = Field(default=None, ge=1)
    vendor: str | None = Field(default=None, max_length=40)
    model: str | None = Field(default=None, max_length=60)
    status: Literal[DEVICE_STATUSES] | None = None
    api_key: str | None = Field(default=None, max_length=200)

    _ip = field_validator("ip_address")(classmethod(lambda cls, v: check_ipv4(v)))
    _mac = field_validator("mac_address", mode="before")(classmethod(lambda cls, v: check_mac(v)))


class AlertIn(Body):
    device_id: int | None = Field(default=None, ge=1)
    severity: Literal[SEVERITIES]
    message: ShortText


class AlertPatch(Body):
    status: Literal[ALERT_STATUSES]


class IpPoolIn(Body):
    name: Name
    network: str
    gateway: str
    area_id: int | None = Field(default=None, ge=1)

    @field_validator("network")
    @classmethod
    def _network(cls, value: str) -> str:
        try:
            network = ipaddress.IPv4Network(value.strip(), strict=True)
        except ValueError as error:
            raise ValueError("Network must be a CIDR block, for example 10.20.0.0/24") from error
        if not 16 <= network.prefixlen <= 30:
            raise ValueError("Use a prefix between /16 and /30")
        return str(network)

    _gw = field_validator("gateway")(
        classmethod(lambda cls, v: _required(check_ipv4(v), "Gateway")))


class ResellerIn(Body):
    name: Name
    company: str | None = Field(default=None, max_length=120)
    mobile: str
    email: str | None = None
    area_id: int | None = Field(default=None, ge=1)
    commission_pct: Decimal = Field(default=Decimal("10"), ge=0, le=50, decimal_places=2)
    status: Literal["active", "inactive"] = "active"

    _mobile = field_validator("mobile")(
        classmethod(lambda cls, v: _required(check_mobile(v), "Mobile number")))
    _email = field_validator("email")(classmethod(lambda cls, v: check_email(v)))


class ResellerPatch(Body):
    name: Name | None = None
    company: str | None = Field(default=None, max_length=120)
    mobile: str | None = None
    email: str | None = None
    area_id: int | None = Field(default=None, ge=1)
    commission_pct: Decimal | None = Field(default=None, ge=0, le=50, decimal_places=2)
    status: Literal["active", "inactive"] | None = None

    _mobile = field_validator("mobile")(classmethod(lambda cls, v: check_mobile(v)))
    _email = field_validator("email")(classmethod(lambda cls, v: check_email(v)))


class RechargeIn(Body):
    amount: Money
    method: Literal[PAYMENT_METHODS]
    reference: str | None = Field(default=None, max_length=60)


class TemplateIn(Body):
    name: Name
    channel: Literal["sms", "email"]
    event: Literal[TEMPLATE_EVENTS]
    subject: str | None = Field(default=None, max_length=160)
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=5, max_length=2000)]
    active: bool = True


class TemplatePatch(Body):
    name: Name | None = None
    channel: Literal["sms", "email"] | None = None
    event: Literal[TEMPLATE_EVENTS] | None = None
    subject: str | None = Field(default=None, max_length=160)
    body: str | None = Field(default=None, min_length=5, max_length=2000)
    active: bool | None = None


class BulkSendIn(Body):
    channel: Literal["sms", "email"]
    audience: Literal["selected", "all_active", "overdue", "suspended", "area"]
    customer_ids: list[int] = Field(default_factory=list, max_length=500)
    area_id: int | None = Field(default=None, ge=1)
    template_id: int | None = Field(default=None, ge=1)
    subject: str | None = Field(default=None, max_length=160)
    body: str | None = Field(default=None, max_length=2000)


class SettingsIn(Body):
    company_name: str | None = Field(default=None, min_length=2, max_length=120)
    company_address: str | None = Field(default=None, max_length=300)
    company_phone: str | None = None
    company_email: str | None = None
    invoice_prefix: str | None = Field(default=None, pattern=r"^[A-Z]{2,6}$")
    tax_pct: Decimal | None = Field(default=None, ge=0, le=50)
    late_fee: Decimal | None = Field(default=None, ge=0, le=100000)
    due_days: int | None = Field(default=None, ge=1, le=60)
    suspend_after_days: int | None = Field(default=None, ge=1, le=120)
    auto_suspend: bool | None = None
    auto_reactivate: bool | None = None
    idle_timeout_minutes: int | None = Field(default=None, ge=5, le=120)
    sms_gateway_url: str | None = Field(default=None, max_length=300)
    sms_api_key: str | None = Field(default=None, max_length=300)
    smtp_host: str | None = Field(default=None, max_length=120)
    smtp_port: int | None = Field(default=None, ge=1, le=65535)
    smtp_user: str | None = Field(default=None, max_length=160)
    smtp_password: str | None = Field(default=None, max_length=300)
    smtp_from: str | None = None

    _phone = field_validator("company_phone")(classmethod(lambda cls, v: check_mobile(v)))
    _email = field_validator("company_email", "smtp_from")(
        classmethod(lambda cls, v: check_email(v)))

    @field_validator("sms_gateway_url")
    @classmethod
    def _url(cls, value: str | None) -> str | None:
        if value and not re.fullmatch(r"https://[^\s]+", value.strip()):
            raise ValueError("Gateway URL must start with https://")
        return value.strip() if value else value


class ProfileIn(Body):
    name: Name
    email: str | None = None

    _email = field_validator("email")(classmethod(lambda cls, v: check_email(v)))


class AdminPatch(Body):
    role: Literal[ADMIN_ROLES] | None = None
    active: bool | None = None
