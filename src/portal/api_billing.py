"""Billing routes: invoices, payments, discounts and adjustments, refunds and the cycle."""

from datetime import date

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import func, select

from .billing import allocate_credit, create_invoice, maybe_reactivate, record_payment, refundable
from .billing import run_billing
from .common import (
    audit, get_or_404, get_settings, money, page_body, paginate, plain, row_dict, today_pk,
)
from .models import Adjustment, Customer, Invoice, Package, Payment, Refund
from .schemas import AdjustmentIn, InvoiceIn, PaymentIn, ReasonIn, RefundIn
from .security import CurrentAdmin, Db, mask_cnic, require

router = APIRouter()


def _with_customer(row: dict, customer: Customer | None) -> dict:
    row["customer"] = customer.full_name if customer else None
    row["account_no"] = customer.account_no if customer else None
    return row


def _month_range(month: str | None) -> tuple[date, date] | None:
    if not month:
        return None
    try:
        year, number = (int(part) for part in month.split("-"))
        start = date(year, number, 1)
    except (TypeError, ValueError) as error:
        raise HTTPException(status_code=422, detail="Month must look like 2026-12.") from error
    end = date(year + (number == 12), number % 12 + 1, 1)
    return start, end


@router.get("/invoices")
def list_invoices(
    db: Db, admin: CurrentAdmin,
    q: str | None = Query(default=None, max_length=80),
    status: str | None = None,
    customer_id: int | None = None,
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    overdue: bool = False,
    sort: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
):
    query = select(Invoice, Customer).join(Customer, Invoice.customer_id == Customer.id)
    if status:
        query = query.where(Invoice.status == status)
    if customer_id:
        query = query.where(Invoice.customer_id == customer_id)
    months = _month_range(month)
    if months:
        query = query.where(Invoice.issue_date >= months[0], Invoice.issue_date < months[1])
    if overdue:
        query = query.where(Invoice.status.in_(("unpaid", "partial")),
                            Invoice.due_date < today_pk())
    rows, total = paginate(
        db, query,
        sort_columns={"id": Invoice.id, "issue_date": Invoice.issue_date,
                      "due_date": Invoice.due_date, "total": Invoice.total,
                      "status": Invoice.status, "customer": Customer.full_name,
                      "invoice_no": Invoice.invoice_no},
        sort=sort, default_sort="-issue_date", page=page, page_size=page_size, search=q,
        search_columns=(Invoice.invoice_no, Customer.full_name, Customer.account_no),
    )
    return page_body([_with_customer(row_dict(i), c) for i, c in rows], total, page, page_size)


@router.get("/invoices/{invoice_id}")
def get_invoice(invoice_id: int, db: Db, admin: CurrentAdmin):
    invoice = get_or_404(db, Invoice, invoice_id, "Invoice")
    customer = db.get(Customer, invoice.customer_id)
    package = db.get(Package, customer.package_id) if customer.package_id else None
    payments = db.scalars(select(Payment).where(Payment.invoice_id == invoice.id))
    settings = get_settings(db)
    return {
        "invoice": row_dict(invoice),
        "customer": {
            "id": customer.id, "account_no": customer.account_no,
            "full_name": customer.full_name, "cnic": mask_cnic(customer.cnic),
            "mobile": customer.mobile, "address": customer.address, "city": customer.city,
            "package": package.name if package else None, "balance": plain(customer.balance),
        },
        "payments": [row_dict(p) for p in payments],
        "company": {key: settings[key] for key in (
            "company_name", "company_address", "company_phone", "company_email")},
    }


@router.post("/invoices", status_code=201)
def add_invoice(body: InvoiceIn, db: Db, admin: CurrentAdmin):
    require(admin, "billing")
    customer = get_or_404(db, Customer, body.customer_id, "Customer")
    if customer.status == "terminated":
        raise HTTPException(status_code=409, detail="This connection is terminated.")
    settings = get_settings(db)
    issue = today_pk()
    if body.due_date and body.due_date < issue:
        raise HTTPException(status_code=422, detail="Due date cannot be in the past.")
    invoice = create_invoice(db, customer, description=body.description, amount=body.amount,
                             issue=issue, settings=settings, due=body.due_date)
    audit(db, admin.name, "invoice", "customer", customer.id, invoice.invoice_no)
    db.commit()
    return row_dict(invoice)


@router.post("/invoices/{invoice_id}/void")
def void_invoice(invoice_id: int, body: ReasonIn, db: Db, admin: CurrentAdmin):
    require(admin, "billing")
    invoice = get_or_404(db, Invoice, invoice_id, "Invoice")
    if invoice.status != "unpaid":
        raise HTTPException(status_code=409, detail="Only an unpaid invoice can be voided.")
    customer = db.get(Customer, invoice.customer_id)
    customer.balance = money(customer.balance) - money(invoice.total)
    invoice.status = "void"
    audit(db, admin.name, "void_invoice", "customer", customer.id,
          f"{invoice.invoice_no}: {body.reason}")
    maybe_reactivate(db, customer, admin.name, get_settings(db))
    db.commit()
    return row_dict(invoice)


@router.get("/payments")
def list_payments(
    db: Db, admin: CurrentAdmin,
    q: str | None = Query(default=None, max_length=80),
    method: str | None = None,
    customer_id: int | None = None,
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    sort: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
):
    query = select(Payment, Customer).join(Customer, Payment.customer_id == Customer.id)
    if method:
        query = query.where(Payment.method == method)
    if customer_id:
        query = query.where(Payment.customer_id == customer_id)
    months = _month_range(month)
    if months:
        query = query.where(func.date(Payment.received_at) >= months[0].isoformat(),
                            func.date(Payment.received_at) < months[1].isoformat())
    rows, total = paginate(
        db, query,
        sort_columns={"id": Payment.id, "received_at": Payment.received_at,
                      "amount": Payment.amount, "customer": Customer.full_name,
                      "method": Payment.method},
        sort=sort, default_sort="-received_at", page=page, page_size=page_size, search=q,
        search_columns=(Payment.receipt_no, Payment.reference, Customer.full_name,
                        Customer.account_no),
    )
    return page_body([_with_customer(row_dict(p), c) for p, c in rows], total, page, page_size)


@router.post("/payments", status_code=201)
def add_payment(body: PaymentIn, db: Db, admin: CurrentAdmin):
    require(admin, "billing")
    customer = get_or_404(db, Customer, body.customer_id, "Customer")
    invoice = None
    if body.invoice_id:
        invoice = get_or_404(db, Invoice, body.invoice_id, "Invoice")
        if invoice.customer_id != customer.id:
            raise HTTPException(status_code=422, detail="This invoice belongs to another customer.")
    payment = record_payment(db, customer, amount=body.amount, method=body.method,
                             reference=body.reference, invoice=invoice, actor=admin.name)
    db.commit()
    return {**row_dict(payment), "customer_status": customer.status,
            "balance": plain(customer.balance)}


@router.get("/payments/{payment_id}")
def get_payment(payment_id: int, db: Db, admin: CurrentAdmin):
    payment = get_or_404(db, Payment, payment_id, "Payment")
    customer = db.get(Customer, payment.customer_id)
    settings = get_settings(db)
    return {
        "payment": row_dict(payment),
        "refunded": plain(money(payment.amount) - refundable(db, payment)),
        "customer": {"id": customer.id, "account_no": customer.account_no,
                     "full_name": customer.full_name, "mobile": customer.mobile,
                     "address": customer.address, "city": customer.city,
                     "balance": plain(customer.balance)},
        "company": {key: settings[key] for key in (
            "company_name", "company_address", "company_phone", "company_email")},
    }


@router.get("/adjustments")
def list_adjustments(db: Db, admin: CurrentAdmin, customer_id: int | None = None,
                     page: int = Query(default=1, ge=1),
                     page_size: int = Query(default=20, ge=1, le=100)):
    query = select(Adjustment, Customer).join(Customer, Adjustment.customer_id == Customer.id)
    if customer_id:
        query = query.where(Adjustment.customer_id == customer_id)
    rows, total = paginate(db, query, sort_columns={"id": Adjustment.id,
                           "at": Adjustment.created_at}, sort=None, default_sort="-at",
                           page=page, page_size=page_size)
    return page_body([_with_customer(row_dict(a), c) for a, c in rows], total, page, page_size)


@router.post("/adjustments", status_code=201)
def add_adjustment(body: AdjustmentIn, db: Db, admin: CurrentAdmin):
    require(admin, "billing")
    customer = get_or_404(db, Customer, body.customer_id, "Customer")
    amount = money(body.amount)
    adjustment = Adjustment(customer_id=customer.id, kind=body.kind, amount=amount,
                            reason=body.reason, created_by=admin.name)
    db.add(adjustment)
    if body.kind == "charge":
        create_invoice(db, customer, description=f"Charge: {body.reason}", amount=amount,
                       issue=today_pk(), settings=get_settings(db))
    else:
        customer.balance = money(customer.balance) - amount
        allocate_credit(db, customer, amount)
        maybe_reactivate(db, customer, admin.name, get_settings(db))
    db.flush()
    audit(db, admin.name, body.kind, "customer", customer.id, f"PKR {amount}: {body.reason}")
    db.commit()
    return {**row_dict(adjustment), "balance": plain(customer.balance)}


@router.get("/refunds")
def list_refunds(db: Db, admin: CurrentAdmin, page: int = Query(default=1, ge=1),
                 page_size: int = Query(default=20, ge=1, le=100)):
    query = select(Refund, Customer).join(Customer, Refund.customer_id == Customer.id)
    rows, total = paginate(db, query, sort_columns={"id": Refund.id, "at": Refund.created_at},
                           sort=None, default_sort="-at", page=page, page_size=page_size)
    return page_body([_with_customer(row_dict(r), c) for r, c in rows], total, page, page_size)


@router.post("/refunds", status_code=201)
def add_refund(body: RefundIn, db: Db, admin: CurrentAdmin):
    require(admin, "billing")
    payment = get_or_404(db, Payment, body.payment_id, "Payment")
    available = refundable(db, payment)
    amount = money(body.amount)
    if amount > available:
        raise HTTPException(status_code=422,
                            detail=f"Only PKR {available:,.2f} of this payment can be refunded.")
    customer = db.get(Customer, payment.customer_id)
    refund = Refund(customer_id=customer.id, payment_id=payment.id, amount=amount,
                    method=body.method, reason=body.reason, created_by=admin.name)
    db.add(refund)
    customer.balance = money(customer.balance) + amount
    db.flush()
    audit(db, admin.name, "refund", "customer", customer.id,
          f"PKR {amount} of {payment.receipt_no}: {body.reason}")
    db.commit()
    return {**row_dict(refund), "balance": plain(customer.balance)}


@router.post("/billing/run")
def billing_run(db: Db, admin: CurrentAdmin):
    require(admin, "billing")
    return run_billing(db, actor=admin.name)


@router.get("/billing/summary")
def billing_summary(db: Db, admin: CurrentAdmin):
    today = today_pk()
    start = today.replace(day=1).isoformat()
    open_statuses = ("unpaid", "partial")
    return {
        "billed_this_month": plain(money(db.scalar(select(func.coalesce(func.sum(
            Invoice.total), 0)).where(
            Invoice.issue_date >= today.replace(day=1), Invoice.status != "void")))),
        "collected_this_month": plain(money(db.scalar(select(func.coalesce(func.sum(
            Payment.amount), 0)).where(func.date(Payment.received_at) >= start)))),
        "outstanding": plain(money(db.scalar(select(func.coalesce(func.sum(
            Customer.balance), 0)).where(Customer.balance > 0)))),
        "overdue_invoices": db.scalar(select(func.count(Invoice.id)).where(
            Invoice.status.in_(open_statuses), Invoice.due_date < today)) or 0,
        "refunded_this_month": plain(money(db.scalar(select(func.coalesce(func.sum(
            Refund.amount), 0)).where(func.date(Refund.created_at) >= start)))),
        "last_run": get_settings(db).get("billing_last_run") or None,
    }
