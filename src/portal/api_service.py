"""Packages, support tickets, technicians and field jobs."""

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import aliased

from .common import (
    PKT, apply_patch, audit, get_or_404, next_number, page_body, paginate, plain, row_dict,
    today_pk,
)
from .models import (
    Area, Customer, Job, JobMaterial, Package, Technician, Ticket, TicketMessage, utc_now,
)
from .schemas import (
    JobIn, JobPatch, MaterialIn, PackageIn, PackagePatch, TechnicianIn, TechnicianPatch, TicketIn,
    TicketMessageIn, TicketPatch,
)
from .security import CurrentAdmin, Db, require

router = APIRouter()

SLA_HOURS = {"urgent": 4, "high": 8, "medium": 24, "low": 72}


def _exists(db, model, item_id, label):
    if item_id is not None and db.get(model, item_id) is None:
        raise HTTPException(status_code=422, detail=f"{label} was not found.")


# Packages ------------------------------------------------------------------

@router.get("/packages")
def list_packages(db: Db, admin: CurrentAdmin, q: str | None = Query(default=None, max_length=80),
                  status: str | None = None, sort: str | None = None,
                  page: int = Query(default=1, ge=1),
                  page_size: int = Query(default=50, ge=1, le=100)):
    subscribers = (select(Customer.package_id, func.count(Customer.id).label("n"))
                   .where(Customer.status.in_(("active", "suspended", "pending")))
                   .group_by(Customer.package_id).subquery())
    query = (select(Package, func.coalesce(subscribers.c.n, 0))
             .outerjoin(subscribers, subscribers.c.package_id == Package.id))
    if status:
        query = query.where(Package.status == status)
    rows, total = paginate(
        db, query, sort_columns={"id": Package.id, "name": Package.name, "price": Package.price,
                                 "speed_mbps": Package.speed_mbps},
        sort=sort, default_sort="price", page=page, page_size=page_size, search=q,
        search_columns=(Package.name,))
    items = [{**row_dict(p), "subscribers": n} for p, n in rows]
    return page_body(items, total, page, page_size)


@router.post("/packages", status_code=201)
def create_package(body: PackageIn, db: Db, admin: CurrentAdmin):
    require(admin, "billing")
    if db.scalar(select(Package.id).where(func.lower(Package.name) == body.name.lower())):
        raise HTTPException(status_code=409, detail="A package with this name already exists.")
    package = Package(**body.model_dump())
    db.add(package)
    db.flush()
    audit(db, admin.name, "create", "package", package.id, package.name)
    db.commit()
    return row_dict(package)


@router.patch("/packages/{package_id}")
def update_package(package_id: int, body: PackagePatch, db: Db, admin: CurrentAdmin):
    require(admin, "billing")
    package = get_or_404(db, Package, package_id, "Package")
    values = body.model_dump(exclude_unset=True)
    for key in ("name", "speed_mbps", "price", "validity_days", "status"):
        if key in values and values[key] is None:
            raise HTTPException(status_code=422, detail=f"{key.replace('_', ' ')} is required.")
    if values.get("name") and db.scalar(select(Package.id).where(
            func.lower(Package.name) == values["name"].lower(), Package.id != package.id)):
        raise HTTPException(status_code=409, detail="A package with this name already exists.")
    changed = apply_patch(package, values)
    if changed:
        audit(db, admin.name, "update", "package", package.id, ", ".join(changed))
    db.commit()
    return row_dict(package)


@router.delete("/packages/{package_id}", status_code=204)
def delete_package(package_id: int, db: Db, admin: CurrentAdmin):
    require(admin, "delete")
    package = get_or_404(db, Package, package_id, "Package")
    if db.scalar(select(func.count(Customer.id)).where(Customer.package_id == package.id)):
        raise HTTPException(status_code=409,
                            detail="Customers use this package. Archive it instead.")
    audit(db, admin.name, "delete", "package", package.id, package.name)
    db.delete(package)
    db.commit()


# Tickets -------------------------------------------------------------------

def _ticket_row(ticket: Ticket, customer: Customer | None, tech: Technician | None) -> dict:
    data = row_dict(ticket)
    data["customer"] = customer.full_name if customer else None
    data["account_no"] = customer.account_no if customer else None
    data["technician"] = tech.name if tech else None
    due = ticket.sla_due_at
    if due is not None and due.tzinfo is None:
        due = due.replace(tzinfo=timezone.utc)
    data["sla_breached"] = bool(
        due and ticket.status in {"open", "in_progress"} and due < datetime.now(timezone.utc))
    return data


@router.get("/tickets")
def list_tickets(
    db: Db, admin: CurrentAdmin,
    q: str | None = Query(default=None, max_length=80),
    status: str | None = None, priority: str | None = None, category: str | None = None,
    technician_id: int | None = None, customer_id: int | None = None,
    sort: str | None = None,
    page: int = Query(default=1, ge=1), page_size: int = Query(default=20, ge=1, le=100),
):
    tech = aliased(Technician)
    query = (select(Ticket, Customer, tech)
             .outerjoin(Customer, Ticket.customer_id == Customer.id)
             .outerjoin(tech, Ticket.technician_id == tech.id))
    for column, value in ((Ticket.status, status), (Ticket.priority, priority),
                          (Ticket.category, category), (Ticket.technician_id, technician_id),
                          (Ticket.customer_id, customer_id)):
        if value not in (None, ""):
            query = query.where(column == value)
    rows, total = paginate(
        db, query,
        sort_columns={"id": Ticket.id, "created_at": Ticket.created_at,
                      "priority": Ticket.priority, "status": Ticket.status,
                      "sla_due_at": Ticket.sla_due_at, "customer": Customer.full_name},
        sort=sort, default_sort="-created_at", page=page, page_size=page_size, search=q,
        search_columns=(Ticket.ticket_no, Ticket.subject, Customer.full_name,
                        Customer.account_no))
    return page_body([_ticket_row(*row) for row in rows], total, page, page_size)


@router.post("/tickets", status_code=201)
def create_ticket(body: TicketIn, db: Db, admin: CurrentAdmin):
    require(admin, "tickets")
    _exists(db, Customer, body.customer_id, "Customer")
    _exists(db, Technician, body.technician_id, "Technician")
    if body.schedule_visit:
        require(admin, "jobs")
        if body.customer_id is None:
            raise HTTPException(status_code=422, detail="Choose the customer the team should visit.")
        if body.visit_at is None:
            raise HTTPException(status_code=422, detail="Choose when the team should visit.")
    ticket = Ticket(
        ticket_no=next_number(db, Ticket, Ticket.ticket_no, "TCK"),
        customer_id=body.customer_id, subject=body.subject, category=body.category,
        priority=body.priority, technician_id=body.technician_id,
        sla_due_at=utc_now() + timedelta(hours=SLA_HOURS[body.priority]),
    )
    db.add(ticket)
    db.flush()
    if body.message:
        db.add(TicketMessage(ticket_id=ticket.id, author=admin.name, body=body.message))
    audit(db, admin.name, "create", "ticket", ticket.id, ticket.ticket_no)
    if body.customer_id:
        audit(db, admin.name, "ticket", "customer", body.customer_id,
              f"{ticket.ticket_no}: {ticket.subject}")
    job_no = None
    if body.schedule_visit:
        visit_at = body.visit_at if body.visit_at.tzinfo else body.visit_at.replace(tzinfo=PKT)
        job = Job(job_no=next_number(db, Job, Job.job_no, "JOB"), customer_id=body.customer_id,
                  ticket_id=ticket.id, technician_id=body.technician_id, kind=body.visit_kind,
                  scheduled_for=visit_at.astimezone(timezone.utc),
                  notes=f"From complaint {ticket.ticket_no}: {ticket.subject}")
        db.add(job)
        db.flush()
        job_no = job.job_no
        if ticket.technician_id:
            ticket.status = "in_progress"
        db.add(TicketMessage(ticket_id=ticket.id, author=admin.name, internal=True,
                             body=f"Visit {job.job_no} scheduled."))
        audit(db, admin.name, "create", "job", job.id, f"{job.job_no} for {ticket.ticket_no}")
    db.commit()
    return {**get_ticket(ticket.id, db, admin), "job_no": job_no}


@router.get("/tickets/{ticket_id}")
def get_ticket(ticket_id: int, db: Db, admin: CurrentAdmin):
    ticket = get_or_404(db, Ticket, ticket_id, "Ticket")
    customer = db.get(Customer, ticket.customer_id) if ticket.customer_id else None
    tech = db.get(Technician, ticket.technician_id) if ticket.technician_id else None
    messages = db.scalars(select(TicketMessage).where(TicketMessage.ticket_id == ticket.id)
                          .order_by(TicketMessage.created_at, TicketMessage.id))
    data = _ticket_row(ticket, customer, tech)
    data["customer_mobile"] = customer.mobile if customer else None
    data["messages"] = [row_dict(m) for m in messages]
    return data


@router.patch("/tickets/{ticket_id}")
def update_ticket(ticket_id: int, body: TicketPatch, db: Db, admin: CurrentAdmin):
    require(admin, "tickets")
    ticket = get_or_404(db, Ticket, ticket_id, "Ticket")
    values = body.model_dump(exclude_unset=True)
    if "technician_id" in values:
        values["technician_id"] = values["technician_id"] or None
        _exists(db, Technician, values["technician_id"], "Technician")
    for key in ("status", "priority", "category"):
        if key in values and values[key] is None:
            values.pop(key)
    if "priority" in values and values["priority"] != ticket.priority:
        values["sla_due_at"] = aware_created(ticket) + timedelta(hours=SLA_HOURS[values["priority"]])
    changed = apply_patch(ticket, values)
    if "status" in changed:
        ticket.resolved_at = utc_now() if ticket.status in {"resolved", "closed"} else None
        db.add(TicketMessage(ticket_id=ticket.id, author=admin.name, internal=True,
                             body=f"Status changed to {ticket.status.replace('_', ' ')}."))
    if changed:
        audit(db, admin.name, "update", "ticket", ticket.id, ", ".join(changed))
    db.commit()
    return get_ticket(ticket.id, db, admin)


def aware_created(ticket: Ticket) -> datetime:
    created = ticket.created_at
    return created.replace(tzinfo=timezone.utc) if created.tzinfo is None else created


@router.post("/tickets/{ticket_id}/messages", status_code=201)
def add_ticket_message(ticket_id: int, body: TicketMessageIn, db: Db, admin: CurrentAdmin):
    require(admin, "tickets")
    ticket = get_or_404(db, Ticket, ticket_id, "Ticket")
    if ticket.status == "closed":
        raise HTTPException(status_code=409, detail="This ticket is closed. Reopen it first.")
    message = TicketMessage(ticket_id=ticket.id, author=admin.name, body=body.body,
                            internal=body.internal)
    db.add(message)
    ticket.updated_at = utc_now()
    db.commit()
    return row_dict(message)


# Technicians ---------------------------------------------------------------

@router.get("/technicians")
def list_technicians(db: Db, admin: CurrentAdmin,
                     q: str | None = Query(default=None, max_length=80),
                     status: str | None = None, area_id: int | None = None,
                     page: int = Query(default=1, ge=1),
                     page_size: int = Query(default=50, ge=1, le=100)):
    open_jobs = (select(Job.technician_id, func.count(Job.id).label("n"))
                 .where(Job.status.in_(("scheduled", "en_route", "in_progress")))
                 .group_by(Job.technician_id).subquery())
    query = (select(Technician, Area, func.coalesce(open_jobs.c.n, 0))
             .outerjoin(Area, Technician.area_id == Area.id)
             .outerjoin(open_jobs, open_jobs.c.technician_id == Technician.id))
    if status:
        query = query.where(Technician.status == status)
    if area_id:
        query = query.where(Technician.area_id == area_id)
    rows, total = paginate(db, query, sort_columns={"id": Technician.id, "name": Technician.name},
                           sort=None, default_sort="name", page=page, page_size=page_size,
                           search=q, search_columns=(Technician.name, Technician.mobile))
    items = [{**row_dict(t), "area": a.name if a else None, "open_jobs": n} for t, a, n in rows]
    return page_body(items, total, page, page_size)


@router.post("/technicians", status_code=201)
def create_technician(body: TechnicianIn, db: Db, admin: CurrentAdmin):
    require(admin, "jobs")
    _exists(db, Area, body.area_id, "Area")
    tech = Technician(**body.model_dump())
    db.add(tech)
    db.flush()
    audit(db, admin.name, "create", "technician", tech.id, tech.name)
    db.commit()
    return row_dict(tech)


@router.patch("/technicians/{tech_id}")
def update_technician(tech_id: int, body: TechnicianPatch, db: Db, admin: CurrentAdmin):
    require(admin, "jobs")
    tech = get_or_404(db, Technician, tech_id, "Technician")
    values = {k: v for k, v in body.model_dump(exclude_unset=True).items()
              if v is not None or k in {"area_id", "skills"}}
    _exists(db, Area, values.get("area_id"), "Area")
    changed = apply_patch(tech, values)
    if changed:
        audit(db, admin.name, "update", "technician", tech.id, ", ".join(changed))
    db.commit()
    return row_dict(tech)


@router.delete("/technicians/{tech_id}", status_code=204)
def delete_technician(tech_id: int, db: Db, admin: CurrentAdmin):
    require(admin, "delete")
    tech = get_or_404(db, Technician, tech_id, "Technician")
    if db.scalar(select(func.count(Job.id)).where(
            Job.technician_id == tech.id,
            Job.status.in_(("scheduled", "en_route", "in_progress")))):
        raise HTTPException(status_code=409, detail="Reassign this technician's open jobs first.")
    for model in (Job, Ticket):
        for row in db.scalars(select(model).where(model.technician_id == tech.id)):
            row.technician_id = None
    audit(db, admin.name, "delete", "technician", tech.id, tech.name)
    db.delete(tech)
    db.commit()


# Jobs ----------------------------------------------------------------------

def _job_row(job: Job, customer: Customer | None, tech: Technician | None) -> dict:
    data = row_dict(job)
    data["customer"] = customer.full_name if customer else None
    data["account_no"] = customer.account_no if customer else None
    data["address"] = customer.address if customer else None
    data["technician"] = tech.name if tech else None
    return data


@router.get("/jobs")
def list_jobs(
    db: Db, admin: CurrentAdmin,
    q: str | None = Query(default=None, max_length=80),
    status: str | None = None, kind: str | None = None, technician_id: int | None = None,
    when: str | None = Query(default=None, pattern=r"^(today|upcoming|past)$"),
    sort: str | None = None,
    page: int = Query(default=1, ge=1), page_size: int = Query(default=20, ge=1, le=100),
):
    tech = aliased(Technician)
    query = (select(Job, Customer, tech)
             .outerjoin(Customer, Job.customer_id == Customer.id)
             .outerjoin(tech, Job.technician_id == tech.id))
    for column, value in ((Job.status, status), (Job.kind, kind),
                          (Job.technician_id, technician_id)):
        if value not in (None, ""):
            query = query.where(column == value)
    if when:
        start = datetime.combine(today_pk(), datetime.min.time(), PKT).astimezone(timezone.utc)
        end = start + timedelta(days=1)
        if when == "today":
            query = query.where(Job.scheduled_for >= start, Job.scheduled_for < end)
        elif when == "upcoming":
            query = query.where(Job.scheduled_for >= end)
        else:
            query = query.where(Job.scheduled_for < start)
    rows, total = paginate(
        db, query,
        sort_columns={"id": Job.id, "scheduled_for": Job.scheduled_for, "status": Job.status,
                      "kind": Job.kind, "technician": tech.name},
        sort=sort, default_sort="-scheduled_for", page=page, page_size=page_size, search=q,
        search_columns=(Job.job_no, Customer.full_name, Customer.account_no))
    return page_body([_job_row(*row) for row in rows], total, page, page_size)


@router.post("/jobs", status_code=201)
def create_job(body: JobIn, db: Db, admin: CurrentAdmin):
    require(admin, "jobs")
    _exists(db, Customer, body.customer_id, "Customer")
    _exists(db, Ticket, body.ticket_id, "Ticket")
    _exists(db, Technician, body.technician_id, "Technician")
    scheduled = body.scheduled_for
    if scheduled.tzinfo is None:
        scheduled = scheduled.replace(tzinfo=PKT)
    job = Job(job_no=next_number(db, Job, Job.job_no, "JOB"), customer_id=body.customer_id,
              ticket_id=body.ticket_id, technician_id=body.technician_id, kind=body.kind,
              scheduled_for=scheduled.astimezone(timezone.utc), notes=body.notes)
    db.add(job)
    db.flush()
    audit(db, admin.name, "create", "job", job.id, job.job_no)
    if body.customer_id:
        audit(db, admin.name, "job", "customer", body.customer_id, f"{job.job_no} {job.kind}")
    db.commit()
    return get_job(job.id, db, admin)


@router.get("/jobs/{job_id}")
def get_job(job_id: int, db: Db, admin: CurrentAdmin):
    job = get_or_404(db, Job, job_id, "Job")
    customer = db.get(Customer, job.customer_id) if job.customer_id else None
    tech = db.get(Technician, job.technician_id) if job.technician_id else None
    materials = db.scalars(select(JobMaterial).where(JobMaterial.job_id == job.id)
                           .order_by(JobMaterial.id))
    data = _job_row(job, customer, tech)
    data["customer_mobile"] = customer.mobile if customer else None
    data["materials"] = [row_dict(m) for m in materials]
    return data


@router.patch("/jobs/{job_id}")
def update_job(job_id: int, body: JobPatch, db: Db, admin: CurrentAdmin):
    require(admin, "jobs")
    job = get_or_404(db, Job, job_id, "Job")
    values = body.model_dump(exclude_unset=True)
    if "technician_id" in values:
        values["technician_id"] = values["technician_id"] or None
        _exists(db, Technician, values["technician_id"], "Technician")
    if values.get("scheduled_for") is not None:
        when = values["scheduled_for"]
        values["scheduled_for"] = (when if when.tzinfo else when.replace(tzinfo=PKT)).astimezone(
            timezone.utc)
    for key in ("status", "scheduled_for"):
        if key in values and values[key] is None:
            values.pop(key)
    changed = apply_patch(job, values)
    if "status" in changed:
        job.completed_at = utc_now() if job.status == "completed" else None
        tech = db.get(Technician, job.technician_id) if job.technician_id else None
        if tech is not None and tech.status != "off_duty":
            tech.status = "on_job" if job.status in {"en_route", "in_progress"} else "available"
    if changed:
        audit(db, admin.name, "update", "job", job.id, ", ".join(changed))
    db.commit()
    return get_job(job.id, db, admin)


@router.post("/jobs/{job_id}/materials", status_code=201)
def add_material(job_id: int, body: MaterialIn, db: Db, admin: CurrentAdmin):
    require(admin, "jobs")
    get_or_404(db, Job, job_id, "Job")
    material = JobMaterial(job_id=job_id, **body.model_dump())
    db.add(material)
    db.commit()
    return row_dict(material)


@router.delete("/jobs/{job_id}/materials/{material_id}", status_code=204)
def delete_material(job_id: int, material_id: int, db: Db, admin: CurrentAdmin):
    require(admin, "jobs")
    material = get_or_404(db, JobMaterial, material_id, "Material")
    if material.job_id != job_id:
        raise HTTPException(status_code=404, detail="Material was not found.")
    db.delete(material)
    db.commit()


__all__ = ["router", "plain"]
