"""Billing cycle: monthly invoices, late fees, payments, refunds and auto-suspend.

``run_billing`` is safe to call many times a day: it only creates what is
missing. The portal runs it lazily once per day (the first dashboard load of the
day) and admins can also run it with the "Run billing" button.

Customer ``balance`` = amount the customer owes. Invoices and charges raise
it; payments, discounts and credits lower it; refunds raise it again.
"""

import calendar
from datetime import date, timedelta
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .common import audit, get_settings, money, next_number, set_setting, setting_bool, today_pk
from .models import Customer, Invoice, Package, Payment, Refund, utc_now


def _period(day: date) -> tuple[date, date]:
    first = day.replace(day=1)
    last = day.replace(day=calendar.monthrange(day.year, day.month)[1])
    return first, last


def create_invoice(
    db: Session,
    customer: Customer,
    *,
    description: str,
    amount: Decimal,
    issue: date,
    settings: dict[str, str],
    period: tuple[date, date] | None = None,
    due: date | None = None,
) -> Invoice:
    amount = money(amount)
    tax = money(amount * money(settings.get("tax_pct")) / Decimal(100))
    invoice = Invoice(
        invoice_no=next_number(db, Invoice, Invoice.invoice_no,
                               f"{settings.get('invoice_prefix') or 'TCL'}-INV"),
        customer_id=customer.id,
        description=description[:200],
        period_start=period[0] if period else None,
        period_end=period[1] if period else None,
        issue_date=issue,
        due_date=due or issue + timedelta(days=int(settings.get("due_days") or 10)),
        amount=amount,
        discount=Decimal("0"),
        tax=tax,
        late_fee=Decimal("0"),
        total=amount + tax,
        paid=Decimal("0"),
        status="unpaid",
    )
    db.add(invoice)
    credit = -money(customer.balance)
    customer.balance = money(customer.balance) + invoice.total
    if credit > 0:
        _apply_credit_to_invoice(invoice, credit)
    db.flush()
    return invoice


def _apply_credit_to_invoice(invoice: Invoice, available: Decimal) -> Decimal:
    open_amount = money(invoice.total) - money(invoice.paid)
    used = min(open_amount, available)
    if used > 0:
        invoice.paid = money(invoice.paid) + used
        invoice.status = "paid" if invoice.paid >= money(invoice.total) else "partial"
    return used


def allocate_credit(db: Session, customer: Customer, amount: Decimal,
                    first_invoice: Invoice | None = None) -> None:
    """Mark the oldest open invoices as paid with ``amount``."""
    remaining = money(amount)
    if first_invoice is not None and first_invoice.status in {"unpaid", "partial"}:
        remaining -= _apply_credit_to_invoice(first_invoice, remaining)
    invoices = db.scalars(
        select(Invoice)
        .where(Invoice.customer_id == customer.id, Invoice.status.in_(("unpaid", "partial")))
        .order_by(Invoice.due_date, Invoice.id)
    )
    for invoice in invoices:
        if remaining <= 0:
            break
        remaining -= _apply_credit_to_invoice(invoice, remaining)


def maybe_reactivate(db: Session, customer: Customer, actor: str,
                     settings: dict[str, str]) -> bool:
    if (
        customer.status == "suspended"
        and money(customer.balance) <= 0
        and setting_bool(settings, "auto_reactivate")
    ):
        customer.status = "active"
        audit(db, actor, "auto_reactivate", "customer", customer.id, "Balance cleared")
        return True
    return False


def record_payment(db: Session, customer: Customer, *, amount: Decimal, method: str,
                   reference: str | None, invoice: Invoice | None, actor: str) -> Payment:
    if customer.status == "terminated":
        raise HTTPException(status_code=409, detail="This connection is terminated.")
    settings = get_settings(db)
    payment = Payment(
        receipt_no=next_number(db, Payment, Payment.receipt_no,
                               f"{settings.get('invoice_prefix') or 'TCL'}-RCP"),
        customer_id=customer.id,
        invoice_id=invoice.id if invoice else None,
        amount=money(amount),
        method=method,
        reference=reference,
        received_by=actor,
    )
    db.add(payment)
    customer.balance = money(customer.balance) - payment.amount
    allocate_credit(db, customer, payment.amount, invoice)
    maybe_reactivate(db, customer, actor, settings)
    db.flush()
    audit(db, actor, "payment", "customer", customer.id,
          f"{payment.receipt_no} PKR {payment.amount} via {method}")
    return payment


def refundable(db: Session, payment: Payment) -> Decimal:
    refunded = db.scalar(
        select(func.coalesce(func.sum(Refund.amount), 0)).where(Refund.payment_id == payment.id)
    )
    return money(payment.amount) - money(refunded)


def run_billing(db: Session, actor: str = "system", today: date | None = None) -> dict[str, int]:
    """Create this month's invoices, add late fees and suspend long-overdue accounts."""
    today = today or today_pk()
    settings = get_settings(db)
    period = _period(today)
    created = late = suspended = 0

    already = set(db.scalars(
        select(Invoice.customer_id).where(Invoice.period_start == period[0])
    ))
    rows = db.execute(
        select(Customer, Package)
        .join(Package, Customer.package_id == Package.id)
        .where(Customer.status == "active")
    ).all()
    for customer, package in rows:
        if customer.id in already or today.day < customer.billing_day:
            continue
        issue = today.replace(day=customer.billing_day)
        create_invoice(
            db, customer,
            description=f"{package.name} internet, {period[0]:%B %Y}",
            amount=package.price, issue=issue, settings=settings, period=period,
        )
        created += 1

    fee = money(settings.get("late_fee"))
    overdue = db.execute(
        select(Invoice, Customer)
        .join(Customer, Invoice.customer_id == Customer.id)
        .where(Invoice.status.in_(("unpaid", "partial")), Invoice.due_date < today)
    ).all()
    suspend_days = int(settings.get("suspend_after_days") or 15)
    auto_suspend = setting_bool(settings, "auto_suspend")
    for invoice, customer in overdue:
        if fee > 0 and money(invoice.late_fee) == 0 and invoice.period_start is not None:
            invoice.late_fee = fee
            invoice.total = money(invoice.total) + fee
            customer.balance = money(customer.balance) + fee
            late += 1
        if (
            auto_suspend
            and customer.status == "active"
            and (today - invoice.due_date).days >= suspend_days
            and money(customer.balance) > 0
        ):
            customer.status = "suspended"
            audit(db, actor, "auto_suspend", "customer", customer.id,
                  f"{invoice.invoice_no} overdue since {invoice.due_date}")
            suspended += 1

    set_setting(db, "billing_last_run", today.isoformat())
    if created or late or suspended:
        audit(db, actor, "billing_run", "billing", None,
              f"{created} invoices, {late} late fees, {suspended} suspended")
    db.commit()
    return {"invoices_created": created, "late_fees_added": late, "suspended": suspended}


def maybe_run_billing(db: Session) -> None:
    if get_settings(db).get("billing_last_run") != today_pk().isoformat():
        run_billing(db)


__all__ = [
    "allocate_credit", "create_invoice", "maybe_reactivate", "maybe_run_billing",
    "record_payment", "refundable", "run_billing", "utc_now",
]
