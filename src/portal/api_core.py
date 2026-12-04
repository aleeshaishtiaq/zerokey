"""Admin profile, dropdown lookups, areas, dashboard, global search, settings and audit log."""

from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import func, or_, select

from . import schemas
from .billing import maybe_run_billing
from .common import (
    INTERNAL_SETTINGS, PKT, SECRET_SETTINGS, apply_patch, audit, get_or_404, get_settings, money,
    page_body, paginate, plain, row_dict, set_setting, today_pk,
)
from .models import (
    Admin, Alert, Area, AuditLog, ConnectionSession, Customer, Device, Invoice, Job, Package,
    Payment, Reseller, Technician, Ticket, UsageDaily,
)
from .schemas import AdminPatch, AreaIn, AreaPatch, ProfileIn, SettingsIn
from .security import ROLE_ACCESS, CurrentAdmin, Db, can, encrypt_secret, mask_cnic, require

router = APIRouter()

PERMISSION_AREAS = ("customers", "customers.network", "billing", "tickets", "jobs", "network",
                    "notifications", "reports", "settings", "delete")


def _admin_out(admin: Admin) -> dict:
    data = row_dict(admin, exclude={"sub"})
    data["permissions"] = {area: can(admin, area) for area in PERMISSION_AREAS}
    # How the member signs in (Auth0 connection), e.g. "auth0" or "google-oauth2".
    data["sign_in"] = admin.sub.split("|", 1)[0] if "|" in admin.sub else "auth0"
    return data


@router.get("/me")
def me(admin: CurrentAdmin):
    return _admin_out(admin)


@router.put("/me")
def update_me(body: ProfileIn, db: Db, admin: CurrentAdmin):
    admin.name = body.name
    if body.email:
        admin.email = body.email
    db.commit()
    return _admin_out(admin)


@router.get("/admins")
def list_admins(db: Db, admin: CurrentAdmin):
    rows = db.scalars(select(Admin).order_by(Admin.created_at))
    return {"items": [row_dict(a, exclude={"sub"}) for a in rows],
            "roles": list(ROLE_ACCESS)}


@router.patch("/admins/{admin_id}")
def update_admin(admin_id: int, body: AdminPatch, db: Db, admin: CurrentAdmin):
    require(admin, "settings")
    target = get_or_404(db, Admin, admin_id, "Admin")
    if target.id == admin.id:
        raise HTTPException(status_code=409, detail="You cannot change your own role or access.")
    changed = apply_patch(target, {k: v for k, v in body.model_dump(exclude_unset=True).items()
                                   if v is not None})
    if changed:
        audit(db, admin.name, "update", "admin", target.id, ", ".join(changed))
    db.commit()
    return row_dict(target, exclude={"sub"})


@router.post("/me/password-change")
def password_change_requested(db: Db, admin: CurrentAdmin):
    """Record that the member asked Auth0 for a password change email (audit log).

    The email itself is sent by Auth0 to the address of the Auth0 account; the
    portal never sees or stores the password.
    """
    audit(db, admin.name, "password_change", "admin", admin.id, "Auth0 password change email")
    db.commit()
    return {"recorded": True}


@router.get("/lookups")
def lookups(db: Db, admin: CurrentAdmin):
    settings = get_settings(db)
    return {
        "areas": [row_dict(a) for a in db.scalars(select(Area).order_by(Area.city, Area.name))],
        "packages": [
            {"id": p.id, "name": p.name, "price": plain(p.price), "speed_mbps": p.speed_mbps}
            for p in db.scalars(select(Package).where(Package.status == "active")
                                .order_by(Package.price))
        ],
        "technicians": [
            {"id": t.id, "name": t.name, "status": t.status, "area_id": t.area_id}
            for t in db.scalars(select(Technician).order_by(Technician.name))
        ],
        "resellers": [
            {"id": r.id, "name": r.name}
            for r in db.scalars(select(Reseller).where(Reseller.status == "active")
                                .order_by(Reseller.name))
        ],
        "devices": [
            {"id": d.id, "name": d.name}
            for d in db.scalars(select(Device).order_by(Device.name))
        ],
        "enums": {
            "cities": schemas.CITIES,
            "customer_statuses": schemas.CUSTOMER_STATUSES,
            "connection_types": schemas.CONNECTION_TYPES,
            "payment_methods": schemas.PAYMENT_METHODS,
            "ticket_categories": schemas.TICKET_CATEGORIES,
            "priorities": schemas.PRIORITIES,
            "ticket_statuses": schemas.TICKET_STATUSES,
            "job_kinds": schemas.JOB_KINDS,
            "job_statuses": schemas.JOB_STATUSES,
            "technician_statuses": schemas.TECH_STATUSES,
            "device_kinds": schemas.DEVICE_KINDS,
            "device_statuses": schemas.DEVICE_STATUSES,
            "severities": schemas.SEVERITIES,
            "template_events": schemas.TEMPLATE_EVENTS,
            "admin_roles": schemas.ADMIN_ROLES,
        },
        "settings": {key: settings[key] for key in (
            "company_name", "company_phone", "idle_timeout_minutes", "invoice_prefix")},
    }


# Areas ---------------------------------------------------------------------

@router.get("/areas")
def list_areas(db: Db, admin: CurrentAdmin):
    counts = dict(db.execute(select(Customer.area_id, func.count(Customer.id))
                             .group_by(Customer.area_id)).all())
    rows = db.scalars(select(Area).order_by(Area.city, Area.name))
    return {"items": [{**row_dict(a), "customers": counts.get(a.id, 0)} for a in rows]}


def _area_unique(db, name: str, city: str, area_id: int | None = None) -> None:
    query = select(Area.id).where(func.lower(Area.name) == name.lower(), Area.city == city)
    if area_id:
        query = query.where(Area.id != area_id)
    if db.scalar(query):
        raise HTTPException(status_code=409, detail="This area already exists in that city.")


@router.post("/areas", status_code=201)
def create_area(body: AreaIn, db: Db, admin: CurrentAdmin):
    require(admin, "settings")
    _area_unique(db, body.name, body.city)
    area = Area(**body.model_dump())
    db.add(area)
    db.flush()
    audit(db, admin.name, "create", "area", area.id, f"{area.name}, {area.city}")
    db.commit()
    return row_dict(area)


@router.patch("/areas/{area_id}")
def update_area(area_id: int, body: AreaPatch, db: Db, admin: CurrentAdmin):
    require(admin, "settings")
    area = get_or_404(db, Area, area_id, "Area")
    values = {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None}
    _area_unique(db, values.get("name", area.name), values.get("city", area.city), area.id)
    apply_patch(area, values)
    db.commit()
    return row_dict(area)


@router.delete("/areas/{area_id}", status_code=204)
def delete_area(area_id: int, db: Db, admin: CurrentAdmin):
    require(admin, "delete")
    area = get_or_404(db, Area, area_id, "Area")
    if db.scalar(select(func.count(Customer.id)).where(Customer.area_id == area.id)):
        raise HTTPException(status_code=409, detail="Customers are linked to this area.")
    audit(db, admin.name, "delete", "area", area.id, area.name)
    db.delete(area)
    db.commit()


# Dashboard -----------------------------------------------------------------

def _month_starts(today: date, count: int) -> list[date]:
    months = []
    year, month = today.year, today.month
    for _ in range(count):
        months.append(date(year, month, 1))
        year, month = (year - 1, 12) if month == 1 else (year, month - 1)
    return list(reversed(months))


@router.get("/dashboard")
def dashboard(db: Db, admin: CurrentAdmin):
    maybe_run_billing(db)
    today = today_pk()
    months = _month_starts(today, 6)
    first = months[0]
    month_start = today.replace(day=1)

    status_counts = dict(db.execute(select(Customer.status, func.count(Customer.id))
                                    .group_by(Customer.status)).all())
    billed = {m: 0.0 for m in months}
    collected = {m: 0.0 for m in months}
    for issue, total in db.execute(select(Invoice.issue_date, Invoice.total).where(
            Invoice.issue_date >= first, Invoice.status != "void")):
        key = issue.replace(day=1)
        if key in billed:
            billed[key] += float(total)
    for received, amount in db.execute(select(Payment.received_at, Payment.amount).where(
            Payment.received_at >= datetime.combine(first, datetime.min.time(), timezone.utc))):
        received = received if received.tzinfo else received.replace(tzinfo=timezone.utc)
        key = received.astimezone(PKT).date().replace(day=1)
        if key in collected:
            collected[key] += float(amount)

    new_customers = {m: 0 for m in months}
    for (created,) in db.execute(select(Customer.created_at).where(
            Customer.created_at >= datetime.combine(first, datetime.min.time(), timezone.utc))):
        created = created if created.tzinfo else created.replace(tzinfo=timezone.utc)
        key = created.astimezone(PKT).date().replace(day=1)
        if key in new_customers:
            new_customers[key] += 1

    usage_since = today - timedelta(days=13)
    usage = dict(db.execute(select(UsageDaily.day,
                                   func.sum(UsageDaily.download_mb + UsageDaily.upload_mb))
                            .where(UsageDaily.day >= usage_since)
                            .group_by(UsageDaily.day)).all())

    day_start = datetime.combine(today, datetime.min.time(), PKT).astimezone(timezone.utc)
    devices = dict(db.execute(select(Device.status, func.count(Device.id))
                              .group_by(Device.status)).all())
    open_tickets = db.scalar(select(func.count(Ticket.id)).where(
        Ticket.status.in_(("open", "in_progress")))) or 0
    breached = db.scalar(select(func.count(Ticket.id)).where(
        Ticket.status.in_(("open", "in_progress")),
        Ticket.sla_due_at < datetime.now(timezone.utc))) or 0
    billed_month = billed.get(month_start, 0.0)
    collected_month = collected.get(month_start, 0.0)

    recent_payments = db.execute(
        select(Payment, Customer).join(Customer, Payment.customer_id == Customer.id)
        .order_by(Payment.received_at.desc(), Payment.id.desc()).limit(6)).all()
    recent_tickets = db.execute(
        select(Ticket, Customer).outerjoin(Customer, Ticket.customer_id == Customer.id)
        .where(Ticket.status.in_(("open", "in_progress")))
        .order_by(Ticket.created_at.desc(), Ticket.id.desc()).limit(6)).all()
    alerts = db.execute(
        select(Alert, Device).outerjoin(Device, Alert.device_id == Device.id)
        .where(Alert.status != "resolved")
        .order_by(Alert.created_at.desc(), Alert.id.desc()).limit(6)).all()
    by_city = db.execute(select(Customer.city, func.count(Customer.id))
                         .where(Customer.status != "terminated")
                         .group_by(Customer.city)).all()
    by_package = db.execute(select(Package.name, func.count(Customer.id))
                            .join(Customer, Customer.package_id == Package.id)
                            .where(Customer.status.in_(("active", "suspended")))
                            .group_by(Package.name).order_by(func.count(Customer.id).desc())).all()

    return {
        "kpis": {
            "customers_total": sum(status_counts.values()),
            "customers": status_counts,
            "new_this_month": new_customers.get(month_start, 0),
            "billed_this_month": round(billed_month, 2),
            "collected_this_month": round(collected_month, 2),
            "collection_rate": round(collected_month / billed_month * 100, 1)
            if billed_month else None,
            "outstanding": plain(money(db.scalar(select(func.coalesce(
                func.sum(Customer.balance), 0)).where(Customer.balance > 0)))),
            "open_tickets": open_tickets,
            "sla_breached": breached,
            "jobs_today": db.scalar(select(func.count(Job.id)).where(
                Job.scheduled_for >= day_start,
                Job.scheduled_for < day_start + timedelta(days=1))) or 0,
            "devices": devices,
            "active_alerts": db.scalar(select(func.count(Alert.id)).where(
                Alert.status != "resolved")) or 0,
            "online_sessions": db.scalar(select(func.count(ConnectionSession.id)).where(
                ConnectionSession.status == "active")) or 0,
        },
        "revenue": [
            {"month": m.strftime("%b %Y"), "billed": round(billed[m], 2),
             "collected": round(collected[m], 2), "new_customers": new_customers[m]}
            for m in months
        ],
        "usage": [
            {"day": (usage_since + timedelta(days=i)).isoformat(),
             "gb": round(float(usage.get(usage_since + timedelta(days=i), 0) or 0) / 1024, 1)}
            for i in range(14)
        ],
        "by_city": [{"city": c, "count": n} for c, n in by_city],
        "by_package": [{"package": p, "count": n} for p, n in by_package],
        "recent_payments": [
            {"id": p.id, "receipt_no": p.receipt_no, "customer": c.full_name,
             "customer_id": c.id, "amount": plain(p.amount), "method": p.method,
             "received_at": plain(p.received_at)} for p, c in recent_payments
        ],
        "recent_tickets": [
            {"id": t.id, "ticket_no": t.ticket_no, "subject": t.subject,
             "priority": t.priority, "status": t.status,
             "customer": c.full_name if c else None,
             "created_at": plain(t.created_at)} for t, c in recent_tickets
        ],
        "alerts": [
            {"id": a.id, "severity": a.severity, "message": a.message,
             "device": d.name if d else None, "created_at": plain(a.created_at)}
            for a, d in alerts
        ],
        "notifications": {
            "count": breached + (db.scalar(select(func.count(Alert.id)).where(
                Alert.status == "open", Alert.severity == "critical")) or 0),
        },
    }


@router.get("/notifications/bell")
def bell(db: Db, admin: CurrentAdmin):
    items = []
    for alert, device in db.execute(
            select(Alert, Device).outerjoin(Device, Alert.device_id == Device.id)
            .where(Alert.status == "open").order_by(Alert.created_at.desc()).limit(6)):
        items.append({"kind": "alert", "id": alert.id, "severity": alert.severity,
                      "title": alert.message, "meta": device.name if device else "Network",
                      "at": plain(alert.created_at)})
    for ticket in db.scalars(
            select(Ticket).where(Ticket.status.in_(("open", "in_progress")),
                                 Ticket.sla_due_at < datetime.now(timezone.utc))
            .order_by(Ticket.sla_due_at).limit(6)):
        items.append({"kind": "ticket", "id": ticket.id, "severity": "warning",
                      "title": f"SLA passed: {ticket.subject}", "meta": ticket.ticket_no,
                      "at": plain(ticket.sla_due_at)})
    items.sort(key=lambda item: item["at"] or "", reverse=True)
    return {"items": items[:10], "count": len(items)}


# Global search -------------------------------------------------------------

@router.get("/search")
def search(db: Db, admin: CurrentAdmin, q: str = Query(min_length=2, max_length=80)):
    like = f"%{q.strip().lower()}%"

    def match(*columns):
        return or_(*[func.lower(column).like(like) for column in columns])

    customers = db.scalars(select(Customer).where(match(
        Customer.full_name, Customer.account_no, Customer.cnic, Customer.mobile,
        Customer.pppoe_username, Customer.static_ip, Customer.mac_address, Customer.email,
        Customer.onu_serial)).order_by(Customer.full_name).limit(8))
    invoices = db.scalars(select(Invoice).where(match(Invoice.invoice_no)).limit(5))
    payments = db.scalars(select(Payment).where(match(Payment.receipt_no, Payment.reference))
                          .limit(5))
    tickets = db.scalars(select(Ticket).where(match(Ticket.ticket_no, Ticket.subject)).limit(5))
    jobs = db.scalars(select(Job).where(match(Job.job_no)).limit(5))
    devices = db.scalars(select(Device).where(match(Device.name, Device.ip_address,
                                                    Device.mac_address)).limit(5))
    resellers = db.scalars(select(Reseller).where(match(Reseller.name, Reseller.company,
                                                        Reseller.mobile)).limit(5))
    return {
        "customers": [{"id": c.id, "title": c.full_name,
                       "meta": f"{c.account_no}, {c.mobile}, {mask_cnic(c.cnic)}",
                       "status": c.status} for c in customers],
        "invoices": [{"id": i.id, "title": i.invoice_no, "meta": i.description,
                      "status": i.status} for i in invoices],
        "payments": [{"id": p.id, "title": p.receipt_no,
                      "meta": f"PKR {p.amount:,.0f} {p.method.replace('_', ' ')}",
                      "status": "paid"} for p in payments],
        "tickets": [{"id": t.id, "title": t.subject, "meta": t.ticket_no,
                     "status": t.status} for t in tickets],
        "jobs": [{"id": j.id, "title": j.job_no, "meta": j.kind, "status": j.status}
                 for j in jobs],
        "devices": [{"id": d.id, "title": d.name, "meta": d.ip_address, "status": d.status}
                    for d in devices],
        "resellers": [{"id": r.id, "title": r.name, "meta": r.company or r.mobile,
                       "status": r.status} for r in resellers],
    }


# Settings and audit ----------------------------------------------------------

@router.get("/settings")
def read_settings(db: Db, admin: CurrentAdmin):
    values = get_settings(db)
    out = {}
    for key, value in values.items():
        if key in INTERNAL_SETTINGS:
            continue
        out[key] = "" if key in SECRET_SETTINGS else value
    out["secrets_set"] = {key: bool(values.get(key)) for key in SECRET_SETTINGS}
    out["billing_last_run"] = values.get("billing_last_run") or None
    return out


@router.put("/settings")
def save_settings(body: SettingsIn, db: Db, admin: CurrentAdmin):
    require(admin, "settings")
    changed = []
    for key, value in body.model_dump(exclude_unset=True).items():
        if value is None:
            continue
        if key in SECRET_SETTINGS:
            text = encrypt_secret(value) if value else ""
        elif isinstance(value, bool):
            text = "true" if value else "false"
        else:
            text = str(value)
        set_setting(db, key, text)
        changed.append(key)
    if changed:
        audit(db, admin.name, "update", "settings", None, ", ".join(changed))
    db.commit()
    return read_settings(db, admin)


@router.get("/audit")
def audit_log(db: Db, admin: CurrentAdmin, q: str | None = Query(default=None, max_length=80),
              entity: str | None = None, page: int = Query(default=1, ge=1),
              page_size: int = Query(default=25, ge=1, le=100)):
    query = select(AuditLog)
    if entity:
        query = query.where(AuditLog.entity == entity)
    rows, total = paginate(db, query, sort_columns={"id": AuditLog.id,
                           "at": AuditLog.created_at}, sort=None, default_sort="-at",
                           page=page, page_size=page_size, search=q,
                           search_columns=(AuditLog.actor, AuditLog.action, AuditLog.detail))
    return page_body([row_dict(r[0]) for r in rows], total, page, page_size)
