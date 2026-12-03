"""Notification templates, bulk SMS and email, the message log and reports (CSV or JSON)."""

import csv
import io
from datetime import date, datetime, time, timedelta, timezone

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy import case, func, select
from sqlalchemy.orm import aliased

from .common import (
    PKT, apply_patch, audit, aware, get_or_404, get_settings, page_body, paginate, plain, row_dict,
    today_pk,
)
from .messaging import customer_values, render, send
from .models import (
    Area, Customer, Invoice, Job, MessageLog, Package, Payment, Technician, Template, Ticket,
    UsageDaily,
)
from .schemas import BulkSendIn, TemplateIn, TemplatePatch
from .security import CurrentAdmin, Db, require

router = APIRouter()


# Templates -----------------------------------------------------------------

@router.get("/templates")
def list_templates(db: Db, admin: CurrentAdmin, channel: str | None = None):
    query = select(Template).order_by(Template.channel, Template.name)
    if channel:
        query = query.where(Template.channel == channel)
    return {"items": [row_dict(t) for t in db.scalars(query)]}


@router.post("/templates", status_code=201)
def create_template(body: TemplateIn, db: Db, admin: CurrentAdmin):
    require(admin, "notifications")
    if db.scalar(select(Template.id).where(func.lower(Template.name) == body.name.lower())):
        raise HTTPException(status_code=409, detail="A template with this name already exists.")
    if body.channel == "email" and not body.subject:
        raise HTTPException(status_code=422, detail="An email template needs a subject.")
    template = Template(**body.model_dump())
    db.add(template)
    db.flush()
    audit(db, admin.name, "create", "template", template.id, template.name)
    db.commit()
    return row_dict(template)


@router.patch("/templates/{template_id}")
def update_template(template_id: int, body: TemplatePatch, db: Db, admin: CurrentAdmin):
    require(admin, "notifications")
    template = get_or_404(db, Template, template_id, "Template")
    values = {k: v for k, v in body.model_dump(exclude_unset=True).items()
              if v is not None or k == "subject"}
    changed = apply_patch(template, values)
    if changed:
        audit(db, admin.name, "update", "template", template.id, ", ".join(changed))
    db.commit()
    return row_dict(template)


@router.delete("/templates/{template_id}", status_code=204)
def delete_template(template_id: int, db: Db, admin: CurrentAdmin):
    require(admin, "notifications")
    template = get_or_404(db, Template, template_id, "Template")
    audit(db, admin.name, "delete", "template", template.id, template.name)
    db.delete(template)
    db.commit()


# Sending -------------------------------------------------------------------

def _audience(db, body: BulkSendIn) -> list[Customer]:
    query = select(Customer)
    if body.audience == "selected":
        if not body.customer_ids:
            raise HTTPException(status_code=422, detail="Choose at least one customer.")
        query = query.where(Customer.id.in_(body.customer_ids))
    elif body.audience == "all_active":
        query = query.where(Customer.status == "active")
    elif body.audience == "overdue":
        overdue = select(Invoice.customer_id).where(
            Invoice.status.in_(("unpaid", "partial")), Invoice.due_date < today_pk())
        query = query.where(Customer.id.in_(overdue), Customer.status != "terminated")
    elif body.audience == "suspended":
        query = query.where(Customer.status == "suspended")
    else:
        if not body.area_id:
            raise HTTPException(status_code=422, detail="Choose an area.")
        query = query.where(Customer.area_id == body.area_id, Customer.status != "terminated")
    return list(db.scalars(query.order_by(Customer.id).limit(501)))


@router.post("/notifications/send")
def bulk_send(body: BulkSendIn, db: Db, admin: CurrentAdmin):
    require(admin, "notifications")
    subject, text = body.subject, body.body
    if body.template_id:
        template = get_or_404(db, Template, body.template_id, "Template")
        if template.channel != body.channel:
            raise HTTPException(status_code=422, detail="This template is for another channel.")
        subject, text = subject or template.subject, text or template.body
    if not text or len(text.strip()) < 3:
        raise HTTPException(status_code=422, detail="Write a message or choose a template.")
    if body.channel == "email" and not subject:
        raise HTTPException(status_code=422, detail="An email needs a subject.")
    customers = _audience(db, body)
    if len(customers) > 500:
        raise HTTPException(status_code=422,
                            detail="More than 500 recipients. Narrow the audience.")
    settings = get_settings(db)
    counts = {"sent": 0, "logged": 0, "failed": 0, "skipped": 0}
    for customer in customers:
        recipient = customer.email if body.channel == "email" else customer.mobile
        if not recipient:
            counts["skipped"] += 1
            continue
        values = customer_values(customer, settings)
        entry = send(db, channel=body.channel, customer=customer, recipient=recipient,
                     subject=render(subject or "", values) or None, body=render(text, values),
                     actor=admin.name, settings=settings)
        counts[entry.status] += 1
    audit(db, admin.name, "bulk_send", "notification", None,
          f"{body.channel} to {len(customers)} ({body.audience})")
    db.commit()
    return {"recipients": len(customers), **counts}


@router.get("/notifications/log")
def message_log(db: Db, admin: CurrentAdmin, q: str | None = Query(default=None, max_length=80),
                channel: str | None = None, status: str | None = None,
                page: int = Query(default=1, ge=1),
                page_size: int = Query(default=25, ge=1, le=100)):
    query = select(MessageLog, Customer).outerjoin(Customer, MessageLog.customer_id == Customer.id)
    if channel:
        query = query.where(MessageLog.channel == channel)
    if status:
        query = query.where(MessageLog.status == status)
    rows, total = paginate(db, query, sort_columns={"id": MessageLog.id,
                           "at": MessageLog.created_at}, sort=None, default_sort="-at",
                           page=page, page_size=page_size, search=q,
                           search_columns=(MessageLog.recipient, MessageLog.body,
                                           Customer.full_name))
    items = [{**row_dict(m), "customer": c.full_name if c else None} for m, c in rows]
    return page_body(items, total, page, page_size)


# Reports -------------------------------------------------------------------

REPORTS = {
    "revenue": "Monthly revenue",
    "payments": "Payments received",
    "outstanding": "Outstanding balances",
    "customers": "Customer list",
    "tickets": "Support tickets",
    "technicians": "Technician performance",
    "usage": "Top data users",
}


def _utc_range(start: date, end: date) -> tuple[datetime, datetime]:
    return (datetime.combine(start, time.min, PKT).astimezone(timezone.utc),
            datetime.combine(end + timedelta(days=1), time.min, PKT).astimezone(timezone.utc))


def _pk_date(value) -> str:
    if value is None:
        return ""
    value = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    return value.astimezone(PKT).strftime("%Y-%m-%d %H:%M")


def _build(db, name: str, start: date, end: date) -> tuple[list[str], list[list]]:
    since, until = _utc_range(start, end)
    if name == "revenue":
        billed: dict[str, float] = {}
        collected: dict[str, float] = {}
        for issue, total in db.execute(select(Invoice.issue_date, Invoice.total).where(
                Invoice.issue_date >= start, Invoice.issue_date <= end,
                Invoice.status != "void")):
            key = issue.strftime("%Y-%m")
            billed[key] = billed.get(key, 0) + float(total)
        for received, amount in db.execute(select(Payment.received_at, Payment.amount).where(
                Payment.received_at >= since, Payment.received_at < until)):
            key = _pk_date(received)[:7]
            collected[key] = collected.get(key, 0) + float(amount)
        months = sorted(set(billed) | set(collected))
        return (["Month", "Billed (PKR)", "Collected (PKR)", "Collection %"], [
            [m, round(billed.get(m, 0), 2), round(collected.get(m, 0), 2),
             round(collected.get(m, 0) / billed[m] * 100, 1) if billed.get(m) else ""]
            for m in months])
    if name == "payments":
        rows = db.execute(select(Payment, Customer).join(Customer, Payment.customer_id == Customer.id)
                          .where(Payment.received_at >= since, Payment.received_at < until)
                          .order_by(Payment.received_at))
        return (["Receipt", "Date", "Account", "Customer", "Method", "Reference", "Amount (PKR)"], [
            [p.receipt_no, _pk_date(p.received_at), c.account_no, c.full_name,
             p.method.replace("_", " "), p.reference or "", plain(p.amount)] for p, c in rows])
    if name == "outstanding":
        oldest = (select(Invoice.customer_id, func.min(Invoice.due_date).label("due"))
                  .where(Invoice.status.in_(("unpaid", "partial")))
                  .group_by(Invoice.customer_id).subquery())
        rows = db.execute(select(Customer, Package, oldest.c.due)
                          .outerjoin(Package, Customer.package_id == Package.id)
                          .outerjoin(oldest, oldest.c.customer_id == Customer.id)
                          .where(Customer.balance > 0).order_by(Customer.balance.desc()))
        return (["Account", "Customer", "Mobile", "City", "Package", "Status", "Oldest due",
                 "Balance (PKR)"], [
            [c.account_no, c.full_name, c.mobile, c.city, p.name if p else "", c.status,
             plain(due) or "", plain(c.balance)] for c, p, due in rows])
    if name == "customers":
        rows = db.execute(select(Customer, Area, Package)
                          .outerjoin(Area, Customer.area_id == Area.id)
                          .outerjoin(Package, Customer.package_id == Package.id)
                          .order_by(Customer.account_no))
        return (["Account", "Customer", "Mobile", "City", "Area", "Package", "Connection",
                 "Status", "Joined", "Balance (PKR)"], [
            [c.account_no, c.full_name, c.mobile, c.city, a.name if a else "",
             p.name if p else "", c.connection_type, c.status, _pk_date(c.created_at)[:10],
             plain(c.balance)] for c, a, p in rows])
    if name == "tickets":
        tech = aliased(Technician)
        rows = db.execute(select(Ticket, Customer, tech)
                          .outerjoin(Customer, Ticket.customer_id == Customer.id)
                          .outerjoin(tech, Ticket.technician_id == tech.id)
                          .where(Ticket.created_at >= since, Ticket.created_at < until)
                          .order_by(Ticket.created_at))
        out = []
        for t, c, tc in rows:
            resolved = t.resolved_at
            due = t.sla_due_at
            met = ""
            if resolved is not None and due is not None:
                met = "yes" if aware(resolved) <= aware(due) else "no"
            out.append([t.ticket_no, _pk_date(t.created_at), c.full_name if c else "",
                        t.category.replace("_", " "), t.priority, t.status.replace("_", " "),
                        tc.name if tc else "", _pk_date(resolved), met])
        return (["Ticket", "Opened", "Customer", "Category", "Priority", "Status", "Technician",
                 "Resolved", "Within SLA"], out)
    if name == "technicians":
        rows = db.execute(
            select(Technician.name,
                   func.count(Job.id),
                   func.sum(case((Job.status == "completed", 1), else_=0)))
            .outerjoin(Job, (Job.technician_id == Technician.id)
                       & (Job.scheduled_for >= since) & (Job.scheduled_for < until))
            .group_by(Technician.name).order_by(Technician.name))
        return (["Technician", "Jobs assigned", "Jobs completed", "Completion %"], [
            [n, total, int(done or 0), round(int(done or 0) / total * 100, 1) if total else ""]
            for n, total, done in rows])
    rows = db.execute(
        select(Customer.account_no, Customer.full_name, Customer.city,
               func.sum(UsageDaily.download_mb), func.sum(UsageDaily.upload_mb))
        .join(UsageDaily, UsageDaily.customer_id == Customer.id)
        .where(UsageDaily.day >= start, UsageDaily.day <= end)
        .group_by(Customer.account_no, Customer.full_name, Customer.city)
        .order_by(func.sum(UsageDaily.download_mb + UsageDaily.upload_mb).desc()).limit(100))
    return (["Account", "Customer", "City", "Download (GB)", "Upload (GB)", "Total (GB)"], [
        [a, n, c, round((d or 0) / 1024, 2), round((u or 0) / 1024, 2),
         round(((d or 0) + (u or 0)) / 1024, 2)] for a, n, c, d, u in rows])


def _csv_cell(value):
    if isinstance(value, str) and value[:1] in {"=", "+", "-", "@", "\t", "\r"}:
        return "'" + value
    return value


@router.get("/reports")
def list_reports(admin: CurrentAdmin):
    return {"items": [{"name": k, "title": v} for k, v in REPORTS.items()]}


@router.get("/reports/{name}")
def run_report(
    name: str, db: Db, admin: CurrentAdmin,
    start: date | None = Query(default=None, alias="from"),
    end: date | None = Query(default=None, alias="to"),
    format: str = Query(default="json", pattern=r"^(json|csv)$"),
):
    if format == "csv":
        require(admin, "reports")
    if name not in REPORTS:
        raise HTTPException(status_code=404, detail="Report was not found.")
    end = end or today_pk()
    start = start or end.replace(day=1) - timedelta(days=150)
    if start > end:
        raise HTTPException(status_code=422, detail="The start date is after the end date.")
    if (end - start).days > 731:
        raise HTTPException(status_code=422, detail="Choose a range of two years or less.")
    columns, rows = _build(db, name, start, end)
    if format == "csv":
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow(columns)
        writer.writerows([[_csv_cell(cell) for cell in row] for row in rows])
        audit(db, admin.name, "export", "report", None, f"{name} {start} to {end}")
        db.commit()
        filename = f"tcl-{name}-{start}-to-{end}.csv"
        return Response(content="\ufeff" + buffer.getvalue(), media_type="text/csv",
                        headers={"Content-Disposition": f'attachment; filename="{filename}"'})
    totals = None
    if rows:
        totals = [round(sum(r[i] for r in rows if isinstance(r[i], (int, float))), 2)
                  if all(isinstance(r[i], (int, float)) or r[i] == "" for r in rows)
                  and "%" not in columns[i] else "" for i in range(len(columns))]
        totals[0] = "Total"
    return {"title": REPORTS[name], "from": start.isoformat(), "to": end.isoformat(),
            "columns": columns, "rows": rows, "totals": totals}
