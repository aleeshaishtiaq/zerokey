"""Customer routes: list, profile, create, edit and connection actions."""

import re
from datetime import timedelta, timezone

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import aliased

from .common import (
    PKT, apply_patch, audit, get_or_404, money, next_number, page_body, paginate, plain, row_dict,
    today_pk,
)
from .models import (
    Area, AuditLog, ConnectionSession, Customer, CustomerNote, Invoice, Job, Package, Payment,
    Reseller, Technician, Ticket, UsageDaily, utc_now,
)
from .schemas import (
    ChangePackageIn, ConnectionRequestIn, CustomerIn, CustomerPatch, NoteIn, ReasonIn,
)
from .security import CurrentAdmin, Db, generate_password, hash_password, mask_cnic, require

router = APIRouter()

LIST_SORT = {
    "id": Customer.id,
    "account_no": Customer.account_no,
    "full_name": Customer.full_name,
    "city": Customer.city,
    "status": Customer.status,
    "balance": Customer.balance,
    "created_at": Customer.created_at,
    "package": Package.name,
}
SEARCH_COLUMNS = (
    Customer.full_name, Customer.account_no, Customer.cnic, Customer.mobile,
    Customer.pppoe_username, Customer.static_ip, Customer.mac_address, Customer.email,
)


def customer_summary(customer: Customer, area: Area | None, package: Package | None) -> dict:
    return {
        "id": customer.id,
        "account_no": customer.account_no,
        "full_name": customer.full_name,
        "cnic": mask_cnic(customer.cnic),
        "mobile": customer.mobile,
        "email": customer.email,
        "city": customer.city,
        "area": area.name if area else None,
        "package": package.name if package else None,
        "package_id": customer.package_id,
        "connection_type": customer.connection_type,
        "status": customer.status,
        "balance": plain(customer.balance),
        "pppoe_username": customer.pppoe_username,
        "static_ip": customer.static_ip,
        "created_at": plain(customer.created_at),
    }


def _check_refs(db, values: dict) -> None:
    for key, model, label in (
        ("area_id", Area, "Area"), ("package_id", Package, "Package"),
        ("reseller_id", Reseller, "Reseller"),
    ):
        if values.get(key) is not None and db.get(model, values[key]) is None:
            raise HTTPException(status_code=422, detail=f"{label} was not found.")


def _check_unique(db, customer_id: int | None, values: dict) -> None:
    for key, label in (("cnic", "CNIC"), ("pppoe_username", "PPPoE username")):
        value = values.get(key)
        if value is None:
            continue
        query = select(Customer.id).where(getattr(Customer, key) == value)
        if customer_id is not None:
            query = query.where(Customer.id != customer_id)
        if db.scalar(query) is not None:
            raise HTTPException(status_code=409, detail=f"{label} is already used by another customer.")


def _close_sessions(db, customer_id: int) -> int:
    sessions = db.scalars(select(ConnectionSession).where(
        ConnectionSession.customer_id == customer_id, ConnectionSession.status == "active"))
    count = 0
    for session in sessions:
        session.status = "closed"
        session.ended_at = utc_now()
        count += 1
    return count


@router.get("/customers")
def list_customers(
    db: Db,
    admin: CurrentAdmin,
    q: str | None = Query(default=None, max_length=80),
    status: str | None = None,
    city: str | None = None,
    area_id: int | None = None,
    package_id: int | None = None,
    reseller_id: int | None = None,
    connection_type: str | None = None,
    due: bool = False,
    sort: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
):
    query = (
        select(Customer, Area, Package)
        .outerjoin(Area, Customer.area_id == Area.id)
        .outerjoin(Package, Customer.package_id == Package.id)
    )
    filters = {
        Customer.status: status, Customer.city: city, Customer.area_id: area_id,
        Customer.package_id: package_id, Customer.reseller_id: reseller_id,
        Customer.connection_type: connection_type,
    }
    for column, value in filters.items():
        if value not in (None, ""):
            query = query.where(column == value)
    if due:
        query = query.where(Customer.balance > 0)
    rows, total = paginate(
        db, query, sort_columns=LIST_SORT, sort=sort, default_sort="-created_at",
        page=page, page_size=page_size, search=q, search_columns=SEARCH_COLUMNS,
    )
    return page_body([customer_summary(*row) for row in rows], total, page, page_size)


@router.post("/customers", status_code=201)
def create_customer(body: CustomerIn, db: Db, admin: CurrentAdmin):
    require(admin, "customers")
    values = body.model_dump()
    _check_refs(db, values)
    _check_unique(db, None, values)
    package = db.get(Package, body.package_id)
    if package.status != "active":
        raise HTTPException(status_code=422, detail="This package is archived.")
    password = generate_password()
    if values["status"] == "active" and values["installation_date"] is None:
        values["installation_date"] = today_pk()
    customer = Customer(
        **values,
        account_no=next_number(db, Customer, Customer.account_no, "TCL"),
        pppoe_password_hash=hash_password(password),
    )
    db.add(customer)
    db.flush()
    audit(db, admin.name, "create", "customer", customer.id, customer.account_no)
    db.commit()
    return {"customer": get_customer(customer.id, db, admin), "pppoe_password": password}


def _pppoe_from_name(db, name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", ".", name.lower()).strip(".")[:30] or "customer"
    candidate, number = base, 1
    while len(candidate) < 4 or db.scalar(
            select(Customer.id).where(Customer.pppoe_username == candidate)) is not None:
        number += 1
        candidate = f"{base}{number}"
    return candidate


@router.get("/connection-requests")
def list_connection_requests(
    db: Db, admin: CurrentAdmin,
    q: str | None = Query(default=None, max_length=80),
    city: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
):
    query = (select(Customer, Area, Package)
             .outerjoin(Area, Customer.area_id == Area.id)
             .outerjoin(Package, Customer.package_id == Package.id)
             .where(Customer.status == "pending"))
    if city:
        query = query.where(Customer.city == city)
    rows, total = paginate(
        db, query, sort_columns={"id": Customer.id, "created_at": Customer.created_at},
        sort=None, default_sort="-created_at", page=page, page_size=page_size, search=q,
        search_columns=(Customer.full_name, Customer.account_no, Customer.mobile, Customer.cnic))
    ids = [row[0].id for row in rows]
    visits: dict[int, Job] = {}
    if ids:
        for job in db.scalars(select(Job).where(Job.customer_id.in_(ids))
                              .order_by(Job.scheduled_for)):
            if job.status != "cancelled":
                visits[job.customer_id] = job
    tech_names = {t.id: t.name for t in db.scalars(select(Technician))}
    items = []
    for customer, area, package in rows:
        data = customer_summary(customer, area, package)
        data["address"] = customer.address
        job = visits.get(customer.id)
        data["visit"] = None if job is None else {
            "id": job.id, "job_no": job.job_no, "kind": job.kind, "status": job.status,
            "scheduled_for": plain(job.scheduled_for),
            "technician": tech_names.get(job.technician_id),
        }
        items.append(data)
    return page_body(items, total, page, page_size)


@router.post("/connection-requests", status_code=201)
def create_connection_request(body: ConnectionRequestIn, db: Db, admin: CurrentAdmin):
    require(admin, "customers")
    values = body.model_dump()
    _check_refs(db, values)
    _check_unique(db, None, {"cnic": body.cnic})
    package = db.get(Package, body.package_id)
    if package.status != "active":
        raise HTTPException(status_code=422, detail="This package is archived.")
    if body.technician_id is not None and db.get(Technician, body.technician_id) is None:
        raise HTTPException(status_code=422, detail="Technician was not found.")
    customer = Customer(
        account_no=next_number(db, Customer, Customer.account_no, "TCL"),
        full_name=body.full_name, father_name=body.father_name, cnic=body.cnic,
        mobile=body.mobile, email=body.email, address=body.address, city=body.city,
        area_id=body.area_id, package_id=body.package_id, connection_type=body.connection_type,
        reseller_id=body.reseller_id, pppoe_username=_pppoe_from_name(db, body.full_name),
        pppoe_password_hash=hash_password(generate_password()), status="pending",
        balance=0,
    )
    db.add(customer)
    db.flush()
    db.add(CustomerNote(customer_id=customer.id, author=admin.name,
                        body=f"New connection request for {package.name}."
                        + (f" {body.notes}" if body.notes else "")))
    job_no = None
    if body.visit_at is not None:
        require(admin, "jobs")
        visit_at = body.visit_at if body.visit_at.tzinfo else body.visit_at.replace(tzinfo=PKT)
        job = Job(job_no=next_number(db, Job, Job.job_no, "JOB"), customer_id=customer.id,
                  technician_id=body.technician_id, kind=body.visit_kind,
                  scheduled_for=visit_at.astimezone(timezone.utc),
                  notes=body.notes or f"New connection, {package.name}")
        db.add(job)
        db.flush()
        job_no = job.job_no
    audit(db, admin.name, "connection_request", "customer", customer.id,
          f"{customer.account_no} {package.name}" + (f", visit {job_no}" if job_no else ""))
    db.commit()
    return {"customer": customer_summary(customer, db.get(Area, customer.area_id)
                                         if customer.area_id else None, package),
            "job_no": job_no}


@router.get("/customers/{customer_id}")
def get_customer(customer_id: int, db: Db, admin: CurrentAdmin, reveal: bool = False):
    customer = get_or_404(db, Customer, customer_id, "Customer")
    data = row_dict(customer, exclude={"pppoe_password_hash"})
    if reveal:
        require(admin, "customers")
        audit(db, admin.name, "reveal_cnic", "customer", customer.id)
        db.commit()
    else:
        data["cnic"] = mask_cnic(customer.cnic)
    area = db.get(Area, customer.area_id) if customer.area_id else None
    package = db.get(Package, customer.package_id) if customer.package_id else None
    reseller = db.get(Reseller, customer.reseller_id) if customer.reseller_id else None
    data["area"] = area.name if area else None
    data["package"] = row_dict(package) if package else None
    data["reseller"] = reseller.name if reseller else None
    data["stats"] = {
        "open_tickets": db.scalar(select(func.count(Ticket.id)).where(
            Ticket.customer_id == customer.id, Ticket.status.in_(("open", "in_progress")))) or 0,
        "unpaid_invoices": db.scalar(select(func.count(Invoice.id)).where(
            Invoice.customer_id == customer.id, Invoice.status.in_(("unpaid", "partial")))) or 0,
        "online": db.scalar(select(func.count(ConnectionSession.id)).where(
            ConnectionSession.customer_id == customer.id,
            ConnectionSession.status == "active")) or 0,
        "last_payment": plain(db.scalar(select(func.max(Payment.received_at)).where(
            Payment.customer_id == customer.id))),
        "usage_30d_mb": db.scalar(select(
            func.coalesce(func.sum(UsageDaily.download_mb + UsageDaily.upload_mb), 0)).where(
            UsageDaily.customer_id == customer.id,
            UsageDaily.day >= today_pk() - timedelta(days=30))) or 0,
    }
    return data


@router.patch("/customers/{customer_id}")
def update_customer(customer_id: int, body: CustomerPatch, db: Db, admin: CurrentAdmin):
    require(admin, "customers")
    customer = get_or_404(db, Customer, customer_id, "Customer")
    values = body.model_dump(exclude_unset=True)
    for key in ("full_name", "cnic", "mobile", "address", "city", "connection_type",
                "billing_day"):
        if key in values and values[key] is None:
            raise HTTPException(status_code=422, detail=f"{key.replace('_', ' ')} is required.")
    _check_refs(db, values)
    _check_unique(db, customer.id, values)
    changed = apply_patch(customer, values)
    if changed:
        audit(db, admin.name, "update", "customer", customer.id, ", ".join(changed))
    db.commit()
    return get_customer(customer.id, db, admin)


@router.delete("/customers/{customer_id}", status_code=204)
def delete_customer(customer_id: int, db: Db, admin: CurrentAdmin):
    require(admin, "delete")
    customer = get_or_404(db, Customer, customer_id, "Customer")
    audit(db, admin.name, "delete", "customer", customer.id,
          f"{customer.account_no} {customer.full_name}")
    for model in (CustomerNote, ConnectionSession, UsageDaily, Payment, Invoice):
        for row in db.scalars(select(model).where(model.customer_id == customer.id)):
            db.delete(row)
    for model in (Ticket, Job):
        for row in db.scalars(select(model).where(model.customer_id == customer.id)):
            row.customer_id = None
    db.delete(customer)
    db.commit()


def _set_status(db, admin, customer_id: int, allowed: set[str], status: str, action: str,
                reason: str | None = None):
    require(admin, "customers")
    customer = get_or_404(db, Customer, customer_id, "Customer")
    if customer.status not in allowed:
        raise HTTPException(
            status_code=409,
            detail=f"A {customer.status} connection cannot be changed to {status}.",
        )
    was_pending = customer.status == "pending"
    customer.status = status
    closed = 0
    password = None
    if status == "active" and was_pending:
        password = generate_password()
        customer.pppoe_password_hash = hash_password(password)
    if status in {"suspended", "terminated"}:
        closed = _close_sessions(db, customer.id)
    if status == "active" and customer.installation_date is None:
        customer.installation_date = today_pk()
    audit(db, admin.name, action, "customer", customer.id, reason)
    db.commit()
    result = {"status": customer.status, "sessions_closed": closed}
    if password:
        result.update(pppoe_username=customer.pppoe_username, pppoe_password=password)
    return result


@router.post("/customers/{customer_id}/suspend")
def suspend_customer(customer_id: int, body: ReasonIn, db: Db, admin: CurrentAdmin):
    return _set_status(db, admin, customer_id, {"active"}, "suspended", "suspend", body.reason)


@router.post("/customers/{customer_id}/activate")
def activate_customer(customer_id: int, db: Db, admin: CurrentAdmin):
    return _set_status(db, admin, customer_id, {"pending", "suspended"}, "active", "activate")


@router.post("/customers/{customer_id}/terminate")
def terminate_customer(customer_id: int, body: ReasonIn, db: Db, admin: CurrentAdmin):
    return _set_status(db, admin, customer_id, {"pending", "active", "suspended"},
                       "terminated", "terminate", body.reason)


@router.post("/customers/{customer_id}/change-package")
def change_package(customer_id: int, body: ChangePackageIn, db: Db, admin: CurrentAdmin):
    require(admin, "customers")
    customer = get_or_404(db, Customer, customer_id, "Customer")
    package = get_or_404(db, Package, body.package_id, "Package")
    if package.status != "active":
        raise HTTPException(status_code=422, detail="This package is archived.")
    if customer.status == "terminated":
        raise HTTPException(status_code=409, detail="This connection is terminated.")
    if customer.package_id == package.id:
        raise HTTPException(status_code=409, detail="The customer is already on this package.")
    old = db.get(Package, customer.package_id) if customer.package_id else None
    customer.package_id = package.id
    audit(db, admin.name, "change_package", "customer", customer.id,
          f"{old.name if old else '-'} -> {package.name}. {body.reason or ''}".strip())
    db.commit()
    return {"package_id": package.id, "package": package.name}


@router.post("/customers/{customer_id}/reset-pppoe")
def reset_pppoe(customer_id: int, db: Db, admin: CurrentAdmin):
    require(admin, "customers.network")
    customer = get_or_404(db, Customer, customer_id, "Customer")
    password = generate_password()
    customer.pppoe_password_hash = hash_password(password)
    _close_sessions(db, customer.id)
    audit(db, admin.name, "reset_pppoe", "customer", customer.id)
    db.commit()
    return {"pppoe_username": customer.pppoe_username, "pppoe_password": password}


@router.post("/customers/{customer_id}/disconnect")
def disconnect_customer(customer_id: int, db: Db, admin: CurrentAdmin):
    require(admin, "customers.network")
    customer = get_or_404(db, Customer, customer_id, "Customer")
    closed = _close_sessions(db, customer.id)
    audit(db, admin.name, "disconnect", "customer", customer.id, f"{closed} session(s)")
    db.commit()
    return {"sessions_closed": closed}


@router.get("/customers/{customer_id}/sessions")
def customer_sessions(customer_id: int, db: Db, admin: CurrentAdmin,
                      page: int = Query(default=1, ge=1),
                      page_size: int = Query(default=10, ge=1, le=100)):
    get_or_404(db, Customer, customer_id, "Customer")
    query = select(ConnectionSession).where(ConnectionSession.customer_id == customer_id)
    rows, total = paginate(db, query, sort_columns={"id": ConnectionSession.id,
                           "started_at": ConnectionSession.started_at},
                           sort=None, default_sort="-started_at", page=page, page_size=page_size)
    return page_body([row_dict(r[0]) for r in rows], total, page, page_size)


@router.get("/customers/{customer_id}/usage")
def customer_usage(customer_id: int, db: Db, admin: CurrentAdmin,
                   days: int = Query(default=30, ge=7, le=90)):
    get_or_404(db, Customer, customer_id, "Customer")
    since = today_pk() - timedelta(days=days - 1)
    rows = db.scalars(select(UsageDaily).where(
        UsageDaily.customer_id == customer_id, UsageDaily.day >= since).order_by(UsageDaily.day))
    return {"items": [row_dict(r, exclude={"id", "customer_id"}) for r in rows]}


def _customer_rows(db, customer_id, model, order, page, page_size):
    get_or_404(db, Customer, customer_id, "Customer")
    query = select(model).where(model.customer_id == customer_id)
    rows, total = paginate(db, query, sort_columns={"id": model.id, "order": order},
                           sort=None, default_sort="-order", page=page, page_size=page_size)
    return page_body([row_dict(r[0]) for r in rows], total, page, page_size)


@router.get("/customers/{customer_id}/invoices")
def customer_invoices(customer_id: int, db: Db, admin: CurrentAdmin,
                      page: int = Query(default=1, ge=1),
                      page_size: int = Query(default=10, ge=1, le=100)):
    return _customer_rows(db, customer_id, Invoice, Invoice.issue_date, page, page_size)


@router.get("/customers/{customer_id}/payments")
def customer_payments(customer_id: int, db: Db, admin: CurrentAdmin,
                      page: int = Query(default=1, ge=1),
                      page_size: int = Query(default=10, ge=1, le=100)):
    return _customer_rows(db, customer_id, Payment, Payment.received_at, page, page_size)


@router.get("/customers/{customer_id}/tickets")
def customer_tickets(customer_id: int, db: Db, admin: CurrentAdmin,
                     page: int = Query(default=1, ge=1),
                     page_size: int = Query(default=10, ge=1, le=100)):
    return _customer_rows(db, customer_id, Ticket, Ticket.created_at, page, page_size)


@router.get("/customers/{customer_id}/jobs")
def customer_jobs(customer_id: int, db: Db, admin: CurrentAdmin,
                  page: int = Query(default=1, ge=1),
                  page_size: int = Query(default=10, ge=1, le=100)):
    get_or_404(db, Customer, customer_id, "Customer")
    tech = aliased(Technician)
    query = (select(Job, tech).outerjoin(tech, Job.technician_id == tech.id)
             .where(Job.customer_id == customer_id))
    rows, total = paginate(db, query, sort_columns={"id": Job.id, "at": Job.scheduled_for},
                           sort=None, default_sort="-at", page=page, page_size=page_size)
    items = [{**row_dict(job), "technician": t.name if t else None} for job, t in rows]
    return page_body(items, total, page, page_size)


@router.get("/customers/{customer_id}/notes")
def customer_notes(customer_id: int, db: Db, admin: CurrentAdmin):
    get_or_404(db, Customer, customer_id, "Customer")
    rows = db.scalars(select(CustomerNote).where(CustomerNote.customer_id == customer_id)
                      .order_by(CustomerNote.created_at.desc(), CustomerNote.id.desc()).limit(100))
    return {"items": [row_dict(r) for r in rows]}


@router.post("/customers/{customer_id}/notes", status_code=201)
def add_note(customer_id: int, body: NoteIn, db: Db, admin: CurrentAdmin):
    require(admin, "customers")
    get_or_404(db, Customer, customer_id, "Customer")
    note = CustomerNote(customer_id=customer_id, body=body.body, author=admin.name)
    db.add(note)
    db.commit()
    return row_dict(note)


@router.get("/customers/{customer_id}/activity")
def customer_activity(customer_id: int, db: Db, admin: CurrentAdmin):
    get_or_404(db, Customer, customer_id, "Customer")
    rows = db.scalars(select(AuditLog).where(
        AuditLog.entity == "customer", AuditLog.entity_id == customer_id)
        .order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(50))
    return {"items": [row_dict(r) for r in rows]}


@router.get("/customers/{customer_id}/statement")
def customer_statement(customer_id: int, db: Db, admin: CurrentAdmin):
    customer = get_or_404(db, Customer, customer_id, "Customer")
    invoices = db.scalars(select(Invoice).where(Invoice.customer_id == customer_id))
    payments = db.scalars(select(Payment).where(Payment.customer_id == customer_id))
    lines = [
        {"date": plain(i.issue_date), "ref": i.invoice_no, "description": i.description,
         "debit": plain(i.total), "credit": 0} for i in invoices
    ] + [
        {"date": plain(p.received_at)[:10], "ref": p.receipt_no,
         "description": f"Payment ({p.method.replace('_', ' ')})",
         "debit": 0, "credit": plain(p.amount)} for p in payments
    ]
    lines.sort(key=lambda line: (line["date"], line["ref"]))
    return {"balance": plain(money(customer.balance)), "lines": lines[-200:]}
