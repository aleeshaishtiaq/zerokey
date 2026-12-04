"""Fill the TCL Portal tables with realistic sample data (Islamabad, Rawalpindi, Lahore, Karachi).

Usage (from the repository root, with DATABASE_URL in .env):

    python -m src.portal.seed            # only when the portal tables are empty
    python -m src.portal.seed --reset    # drop the portal tables and seed again

Only the ``portal_*`` tables are touched. Telemetry and risk tables are never
changed. The default super admin is the first subject in PORTAL_SUPER_ADMINS
(or, if that is empty, the first one in AUTH0_ALLOWED_SUBJECTS).
"""

import argparse
import os
import random
import sys
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal

from sqlalchemy import BigInteger, Integer, create_engine, func, select, text
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from ..api import settings as _env  # noqa: F401  (loads .env)
from ..data.database import database_configured, get_engine
from . import db as portal_db
from .billing import run_billing
from .common import DEFAULT_SETTINGS, PKT, money, today_pk
from .models import (
    Admin, Alert, Area, ConnectionSession, Customer, CustomerNote, Device, Invoice, IpPool, Job,
    JobMaterial, MessageLog, Package, Payment, PortalBase, Reseller, ResellerRecharge, Setting,
    Technician, Template, Ticket, TicketMessage, UsageDaily,
)
from .security import hash_password

AREAS = {
    "Islamabad": ["G-9 Markaz", "F-10", "I-8", "E-11", "Bahria Enclave"],
    "Rawalpindi": ["Saddar", "Satellite Town", "Bahria Town Phase 7", "Chaklala Scheme 3"],
    "Lahore": ["Gulberg III", "DHA Phase 5", "Johar Town", "Model Town"],
    "Karachi": ["Clifton Block 5", "DHA Phase 6", "Gulshan-e-Iqbal", "North Nazimabad"],
}
CNIC_PREFIX = {"Islamabad": "61101", "Rawalpindi": "37405", "Lahore": "35202", "Karachi": "42201"}
STREETS = {
    "Islamabad": "Street {n}, House {h}",
    "Rawalpindi": "Gali {n}, House {h}",
    "Lahore": "Street {n}, House {h}",
    "Karachi": "Plot {h}, Lane {n}",
}
PACKAGES = [
    ("TCL Lite 10", 10, 150, 2, "2500", "Light browsing and video calls for one or two people."),
    ("TCL Home 20", 20, 400, 4, "3500", "Streaming and online classes for a small family."),
    ("TCL Family 35", 35, None, None, "4800", "Unlimited data for a busy household."),
    ("TCL Pro 50", 50, None, None, "6500", "Work from home, gaming and 4K streaming."),
    ("TCL Ultra 100", 100, None, None, "9900", "Fibre speed for large homes and creators."),
    ("TCL Business 200", 200, None, None, "18500", "Offices and shops with a static IP."),
]
FIRST = ["Ahmed", "Ali", "Usman", "Bilal", "Hamza", "Hassan", "Saad", "Zain", "Umar", "Faisal",
         "Imran", "Kashif", "Tariq", "Asad", "Fahad", "Ayesha", "Fatima", "Sana", "Hina", "Maryam",
         "Zainab", "Amna", "Rabia", "Mehwish", "Nida", "Saima", "Iqra", "Sadia", "Komal", "Anum"]
LAST = ["Khan", "Ahmed", "Malik", "Qureshi", "Butt", "Chaudhry", "Raza", "Sheikh", "Siddiqui",
        "Abbasi", "Mirza", "Hashmi", "Javed", "Akhtar", "Iqbal", "Rana", "Bhatti", "Awan",
        "Shah", "Baig"]
FATHER = ["Muhammad Aslam", "Abdul Rashid", "Ghulam Mustafa", "Muhammad Yousaf", "Shahid Mehmood",
          "Nazir Ahmed", "Khalid Hussain", "Javed Iqbal", "Abdul Majeed", "Sajid Ali"]
TECHS = [("Waqas Ahmed", "Islamabad", "Fibre splicing, ONU setup"),
         ("Adeel Abbasi", "Islamabad", "Wireless links, routers"),
         ("Naveed Akhtar", "Rawalpindi", "Fibre splicing, OTDR"),
         ("Shoaib Malik", "Rawalpindi", "Installations, cabling"),
         ("Kamran Butt", "Lahore", "Fibre splicing, ONU setup"),
         ("Rizwan Chaudhry", "Lahore", "Routers, Wi-Fi tuning"),
         ("Junaid Siddiqui", "Karachi", "Fibre splicing, OTDR"),
         ("Arsalan Qureshi", "Karachi", "Installations, wireless")]
RESELLERS = [("Hafeez Traders", "Hafeez Ur Rehman", "Rawalpindi"),
             ("Al-Madina Net", "Shakeel Anwar", "Lahore"),
             ("Sea View Communications", "Farhan Ali", "Karachi"),
             ("Capital Connect", "Naeem Qureshi", "Islamabad")]
ROUTERS = ["Huawei HG8145V5", "ZTE F670L", "TP-Link Archer C6", "Tenda AC10", "Nokia G-240W"]
METHODS = ["cash", "jazzcash", "easypaisa", "bank_transfer", "card"]
TICKET_SUBJECTS = {
    "no_internet": ["Internet down since morning", "Red LOS light on router", "No connection"],
    "technical_issue": ["Connection drops every evening", "Cannot open some websites"],
    "repair_request": ["Fibre cable cut outside the house", "Router port broken"],
    "team_visit": ["Please send a team to check wiring", "Team visit for new room Wi-Fi"],
    "slow_speed": ["Speed lower than package", "Slow speed at night", "Buffering on videos"],
    "billing": ["Payment not showing", "Wrong amount on bill", "Need invoice copy"],
    "hardware": ["Router restarting again and again", "Wi-Fi range is weak", "Charger damaged"],
    "relocation": ["Shifting to a new house", "Move router to upper floor"],
    "other": ["Want a static IP", "Change Wi-Fi password", "Upgrade enquiry"],
}
TEMPLATES = [
    ("Welcome", "sms", "welcome", None,
     "Welcome to {company}, {name}! Your account {account_no} is active. Help: {phone}"),
    ("Invoice ready", "sms", "invoice", None,
     "Dear {name}, your {company} bill is ready. Amount due PKR {balance}. Account {account_no}."),
    ("Due reminder", "sms", "due_reminder", None,
     "Reminder: PKR {balance} is due on account {account_no}. Pay by JazzCash, Easypaisa or bank."),
    ("Suspension notice", "sms", "suspension", None,
     "Dear {name}, service on {account_no} is suspended for an unpaid balance of PKR {balance}."),
    ("Payment received", "sms", "payment", None,
     "Thank you {name}. We received your payment. Balance now PKR {balance}."),
    ("Monthly invoice email", "email", "invoice", "Your {company} invoice",
     "Dear {name},\n\nYour monthly invoice for account {account_no} is ready. "
     "Amount due: PKR {balance}.\n\nThank you for choosing {company}."),
]


def _mobile(rng: random.Random) -> str:
    return f"03{rng.choice(['00', '01', '03', '05', '11', '21', '33', '45', '36'])}-{rng.randint(1000000, 9999999)}"


def _at(day: date, hour: int, minute: int = 0) -> datetime:
    return datetime.combine(day, time(hour, minute), PKT).astimezone(timezone.utc)


def _month_start(day: date, back: int) -> date:
    total = day.year * 12 + day.month - 1 - back
    return date(total // 12, total % 12 + 1, 1)


def _default_admin_subject() -> str | None:
    for name in ("PORTAL_SUPER_ADMINS", "AUTH0_ALLOWED_SUBJECTS"):
        values = [v.strip() for v in os.getenv(name, "").split(",") if v.strip()]
        if values:
            return values[0]
    return None


def seed(session: Session, *, today: date | None = None, customers: int = 120,
         rng_seed: int = 2026) -> dict[str, int]:
    rng = random.Random(rng_seed)
    today = today or today_pk()
    now = datetime.now(timezone.utc)
    seeded_password = hash_password("Tcl-Seed-Only-1")

    # The live portal may already have written settings and its first staff
    # member (who is then the super admin): keep those, add only what is missing.
    existing = set(session.scalars(select(Setting.key)))
    for key, value in DEFAULT_SETTINGS.items():
        if key not in existing:
            session.add(Setting(key=key, value=value))
    if not session.scalar(select(func.count(Admin.id))):
        subject = _default_admin_subject() or "seed|tcl-administrator"
        session.add(Admin(sub=subject, name="TCL Administrator", email="admin@tcl.com.pk",
                          role="super_admin", active=True))

    areas: dict[str, list[Area]] = {}
    for city, names in AREAS.items():
        areas[city] = [Area(name=name, city=city) for name in names]
        session.add_all(areas[city])
    packages = [Package(name=n, speed_mbps=s, data_limit_gb=d, fup_speed_mbps=f,
                        price=Decimal(p), validity_days=30, description=desc)
                for n, s, d, f, p, desc in PACKAGES]
    packages.append(Package(name="TCL Starter 6", speed_mbps=6, data_limit_gb=80,
                            fup_speed_mbps=1, price=Decimal("1800"), status="archived",
                            description="Older plan kept for existing customers."))
    session.add_all(packages)
    techs = []
    for name, city, skills in TECHS:
        techs.append(Technician(name=name, mobile=_mobile(rng), area_id=None, skills=skills,
                                status=rng.choice(["available", "available", "on_job"])))
    session.add_all(techs)
    resellers = []
    for company, name, city in RESELLERS:
        resellers.append(Reseller(name=name, company=company, mobile=_mobile(rng),
                                  email=f"{company.split()[0].lower()}@resellers.pk",
                                  commission_pct=Decimal(rng.choice(["8", "10", "12"])),
                                  balance=Decimal(rng.randint(15, 90) * 1000)))
    session.add_all(resellers)
    session.flush()
    for tech, (_, city, _) in zip(techs, TECHS):
        tech.area_id = rng.choice(areas[city]).id
    for reseller, (_, _, city) in zip(resellers, RESELLERS):
        reseller.area_id = areas[city][0].id
        session.add(ResellerRecharge(reseller_id=reseller.id, amount=Decimal("50000"),
                                     method="bank_transfer", reference=f"IBFT{rng.randint(10**7, 10**8)}",
                                     created_by="TCL Administrator", created_at=now - timedelta(days=20)))

    city_weights = ["Islamabad"] * 4 + ["Rawalpindi"] * 3 + ["Lahore"] * 3 + ["Karachi"] * 3
    used_cnic: set[str] = set()
    used_user: set[str] = set()
    customer_rows: list[Customer] = []
    for index in range(1, customers + 1):
        city = rng.choice(city_weights)
        area = rng.choice(areas[city])
        first, last = rng.choice(FIRST), rng.choice(LAST)
        while True:
            cnic = f"{CNIC_PREFIX[city]}-{rng.randint(1000000, 9999999)}-{rng.randint(1, 9)}"
            if cnic not in used_cnic:
                used_cnic.add(cnic)
                break
        username = f"{first}.{last}".lower()
        while username in used_user:
            username = f"{first}.{last}{rng.randint(2, 99)}".lower()
        used_user.add(username)
        joined = today - timedelta(days=rng.randint(5, 240))
        package = rng.choices(packages[:6], weights=[10, 22, 26, 20, 10, 4])[0]
        roll = rng.random()
        status = "active" if roll < 0.82 else "pending" if roll < 0.88 else "suspended" \
            if roll < 0.95 else "terminated"
        if status == "pending":
            joined = today - timedelta(days=rng.randint(0, 6))
        business = package.name.endswith("200")
        customer = Customer(
            account_no=f"TCL-{index:06d}",
            full_name=f"{first} {last}",
            father_name=rng.choice(FATHER),
            cnic=cnic,
            mobile=_mobile(rng),
            alt_mobile=_mobile(rng) if rng.random() < 0.3 else None,
            email=f"{username.replace('.', '')}@{rng.choice(['gmail.com', 'yahoo.com', 'outlook.com'])}"
            if rng.random() < 0.7 else None,
            address=f"{STREETS[city].format(n=rng.randint(1, 60), h=rng.randint(1, 900))}, {area.name}, {city}",
            city=city,
            area_id=area.id,
            gps_lat={"Islamabad": 33.69, "Rawalpindi": 33.6, "Lahore": 31.52,
                     "Karachi": 24.86}[city] + rng.uniform(-0.05, 0.05),
            gps_lng={"Islamabad": 73.05, "Rawalpindi": 73.05, "Lahore": 74.35,
                     "Karachi": 67.03}[city] + rng.uniform(-0.05, 0.05),
            connection_type=rng.choices(["fiber", "wireless", "dsl"], weights=[80, 15, 5])[0],
            package_id=package.id,
            reseller_id=rng.choice(resellers).id if rng.random() < 0.25 else None,
            pppoe_username=username,
            pppoe_password_hash=seeded_password,
            static_ip=f"110.93.{rng.randint(200, 230)}.{rng.randint(2, 250)}" if business else None,
            mac_address=":".join(f"{rng.randint(0, 255):02X}" for _ in range(6)),
            onu_serial=f"HWTC{rng.randint(10**7, 10**8 - 1):08X}" if status != "pending" else None,
            router_model=rng.choice(ROUTERS),
            installation_date=joined if status != "pending" else None,
            billing_day=rng.choice([1, 1, 1, 5, 10, 15]),
            status=status,
            balance=Decimal("0"),
            created_at=_at(joined, rng.randint(9, 18), rng.randint(0, 59)),
        )
        customer_rows.append(customer)
    session.add_all(customer_rows)
    session.flush()

    invoice_no = receipt_no = 0
    price = {p.id: money(p.price) for p in packages}
    names = {p.id: p.name for p in packages}
    to_pay: list[tuple[Customer, Invoice, date]] = []
    for customer in customer_rows:
        if customer.status == "pending":
            continue
        late_payer = customer.status == "suspended" or rng.random() < 0.08
        for back in range(5, -1, -1):
            period = _month_start(today, back)
            issue = period.replace(day=customer.billing_day)
            if issue < customer.installation_date or issue > today:
                continue
            if customer.status == "terminated" and back == 0:
                continue
            invoice_no += 1
            amount = price[customer.package_id]
            next_month = _month_start(today, back - 1)
            invoice = Invoice(
                invoice_no=f"TCL-INV-{invoice_no:06d}", customer_id=customer.id,
                description=f"{names[customer.package_id]} internet, {period:%B %Y}",
                period_start=period, period_end=next_month - timedelta(days=1),
                issue_date=issue, due_date=issue + timedelta(days=10), amount=amount,
                discount=Decimal("0"), tax=Decimal("0"), late_fee=Decimal("0"), total=amount,
                paid=Decimal("0"), status="unpaid",
                created_at=_at(issue, 6),
            )
            session.add(invoice)
            customer.balance += amount
            unpaid_recent = late_payer and back <= 1
            pay_chance = 0.55 if back == 0 else 0.97
            if not unpaid_recent and rng.random() < pay_chance:
                to_pay.append((customer, invoice, min(issue + timedelta(days=rng.randint(0, 12)),
                                                      today)))
    session.flush()
    for customer, invoice, paid_on in to_pay:
        receipt_no += 1
        session.add(Payment(
            receipt_no=f"TCL-RCP-{receipt_no:06d}", customer_id=customer.id,
            invoice_id=invoice.id, amount=invoice.total, method=rng.choice(METHODS),
            reference=f"TXN{rng.randint(10**9, 10**10 - 1)}" if rng.random() < 0.7 else None,
            received_at=_at(paid_on, rng.randint(10, 20), rng.randint(0, 59)),
            received_by=rng.choice(["Front desk", "TCL Administrator", "Billing team"]),
        ))
        invoice.paid = invoice.total
        invoice.status = "paid"
        customer.balance -= invoice.total

    tickets = []
    active = [c for c in customer_rows if c.status in {"active", "suspended"}]
    for index in range(1, 37):
        customer = rng.choice(active)
        category = rng.choices(list(TICKET_SUBJECTS), weights=[22, 10, 8, 6, 20, 12, 12, 5, 5])[0]
        priority = rng.choices(["low", "medium", "high", "urgent"], weights=[20, 45, 25, 10])[0]
        opened = now - timedelta(hours=rng.randint(1, 24 * 45))
        status = "open" if opened > now - timedelta(days=2) and rng.random() < 0.6 else \
            rng.choice(["in_progress", "resolved", "closed", "closed"])
        hours = {"urgent": 4, "high": 8, "medium": 24, "low": 72}[priority]
        ticket = Ticket(
            ticket_no=f"TCK-{index:06d}", customer_id=customer.id,
            subject=rng.choice(TICKET_SUBJECTS[category]), category=category, priority=priority,
            status=status, technician_id=rng.choice(techs).id if status != "open" else None,
            sla_due_at=opened + timedelta(hours=hours),
            resolved_at=opened + timedelta(hours=rng.randint(1, hours + 12))
            if status in {"resolved", "closed"} else None,
            created_at=opened, updated_at=opened,
        )
        tickets.append(ticket)
    session.add_all(tickets)
    session.flush()
    for ticket in tickets:
        session.add(TicketMessage(ticket_id=ticket.id, author="Customer call",
                                  body="Customer reported the issue on the helpline.",
                                  created_at=ticket.created_at))
        if ticket.status != "open":
            session.add(TicketMessage(ticket_id=ticket.id, author="Support desk", internal=True,
                                      body="Checked the line from the NOC. Technician assigned.",
                                      created_at=ticket.created_at + timedelta(minutes=40)))

    job_kinds = ["installation", "repair", "repair", "team_visit", "relocation", "survey"]
    for index in range(1, 29):
        kind = rng.choice(job_kinds)
        offset = rng.randint(-20, 6)
        day = today + timedelta(days=offset)
        status = "completed" if offset < 0 else rng.choice(
            ["scheduled", "scheduled", "en_route", "in_progress"])
        if offset > 0:
            status = "scheduled"
        pool = [c for c in customer_rows if c.status == "pending"] if kind == "installation" \
            else active
        customer = rng.choice(pool or active)
        job = Job(job_no=f"JOB-{index:06d}", customer_id=customer.id, kind=kind,
                  technician_id=rng.choice(techs).id, scheduled_for=_at(day, rng.randint(9, 17)),
                  status=status, notes="Call the customer 30 minutes before arriving.",
                  completed_at=_at(day, 18) if status == "completed" else None,
                  created_at=_at(day - timedelta(days=2), 11))
        session.add(job)
        session.flush()
        if status == "completed":
            session.add(JobMaterial(job_id=job.id, item="Drop fibre cable (m)",
                                    quantity=rng.randint(20, 120), unit_cost=Decimal("35")))
            session.add(JobMaterial(job_id=job.id, item="Fast connector", quantity=2,
                                    unit_cost=Decimal("150")))

    device_rows = []
    for city, city_areas in areas.items():
        code = city[:3].upper()
        device_rows.append(Device(name=f"{code}-CORE-01", kind="router",
                                  ip_address=f"10.{len(device_rows) + 1}.0.1", vendor="MikroTik",
                                  model="CCR2116", area_id=city_areas[0].id,
                                  uptime_hours=rng.randint(200, 3000), cpu_pct=rng.randint(8, 40)))
        device_rows.append(Device(name=f"{code}-NAS-01", kind="nas",
                                  ip_address=f"10.{len(device_rows) + 1}.0.2", vendor="MikroTik",
                                  model="CCR1036", area_id=city_areas[0].id,
                                  uptime_hours=rng.randint(200, 3000), cpu_pct=rng.randint(15, 70)))
        for number, area in enumerate(city_areas[:3], start=1):
            device_rows.append(Device(
                name=f"{code}-OLT-{number:02d}", kind="olt",
                ip_address=f"10.{len(device_rows) + 1}.1.{number}", vendor="Huawei",
                model="MA5800-X7", area_id=area.id, uptime_hours=rng.randint(24, 2000),
                cpu_pct=rng.randint(10, 60)))
    for device in device_rows:
        device.mac_address = ":".join(f"{rng.randint(0, 255):02X}" for _ in range(6))
        device.last_seen_at = now - timedelta(minutes=rng.randint(0, 4))
    device_rows[4].status = "degraded"
    device_rows[4].cpu_pct = 91
    device_rows[11].status = "offline"
    device_rows[11].last_seen_at = now - timedelta(hours=3)
    session.add_all(device_rows)
    session.flush()
    session.add_all([
        Alert(device_id=device_rows[11].id, severity="critical",
              message=f"{device_rows[11].name} is not answering ping", created_at=now - timedelta(hours=3)),
        Alert(device_id=device_rows[4].id, severity="warning",
              message=f"High CPU on {device_rows[4].name} (91%)", created_at=now - timedelta(minutes=50)),
        Alert(device_id=device_rows[7].id, severity="warning", status="acknowledged",
              message="PON port 0/1/3 optical power low", created_at=now - timedelta(hours=7)),
        Alert(device_id=device_rows[1].id, severity="info", status="resolved",
              message="Scheduled reboot completed", created_at=now - timedelta(days=2),
              resolved_at=now - timedelta(days=2, minutes=-15)),
    ])
    for number, (city, city_areas) in enumerate(areas.items(), start=1):
        session.add(IpPool(name=f"{city} residential", network=f"100.{64 + number}.0.0/22",
                           gateway=f"100.{64 + number}.0.1", area_id=city_areas[0].id,
                           used=rng.randint(180, 700)))
    session.add(IpPool(name="Business static", network="110.93.200.0/24",
                       gateway="110.93.200.1", used=9))

    for name, channel, event, subject, body in TEMPLATES:
        session.add(Template(name=name, channel=channel, event=event, subject=subject, body=body))

    usage_rows = sessions = 0
    for customer in customer_rows:
        if customer.status != "active":
            continue
        speed = {p.id: p.speed_mbps for p in packages}[customer.package_id]
        for back in range(30):
            day = today - timedelta(days=back)
            if day < customer.installation_date:
                break
            down = int(rng.uniform(0.6, 1.4) * speed * 140)
            session.add(UsageDaily(customer_id=customer.id, day=day, download_mb=down,
                                   upload_mb=int(down * rng.uniform(0.08, 0.2))))
            usage_rows += 1
        if rng.random() < 0.78:
            session.add(ConnectionSession(
                customer_id=customer.id, started_at=now - timedelta(hours=rng.randint(1, 90)),
                ip_address=customer.static_ip or f"100.{rng.randint(65, 68)}.{rng.randint(0, 3)}.{rng.randint(2, 254)}",
                nas_name=f"{customer.city[:3].upper()}-NAS-01",
                download_mb=rng.randint(200, 9000), upload_mb=rng.randint(20, 900)))
            sessions += 1
        for back in range(1, 3):
            start = now - timedelta(days=back * 3, hours=rng.randint(1, 20))
            session.add(ConnectionSession(
                customer_id=customer.id, started_at=start, ended_at=start + timedelta(hours=rng.randint(2, 40)),
                ip_address=f"100.{rng.randint(65, 68)}.{rng.randint(0, 3)}.{rng.randint(2, 254)}",
                nas_name=f"{customer.city[:3].upper()}-NAS-01", status="closed",
                download_mb=rng.randint(500, 20000), upload_mb=rng.randint(50, 2000)))

    for customer in rng.sample(active, 10):
        session.add(CustomerNote(customer_id=customer.id, author="Support desk",
                                 body="Prefers a call after 5 pm. Router is on the first floor."))
        session.add(MessageLog(channel="sms", recipient=customer.mobile, customer_id=customer.id,
                               body=f"Dear {customer.full_name}, your TCL bill is ready.",
                               status="logged", created_by="Billing team",
                               created_at=now - timedelta(days=rng.randint(1, 20))))
    session.commit()
    result = run_billing(session, actor="seed", today=today)
    return {
        "customers": len(customer_rows), "invoices": invoice_no, "payments": receipt_no,
        "tickets": len(tickets), "devices": len(device_rows), "usage_rows": usage_rows,
        "online_sessions": sessions, **result,
    }


def _copy_to(target, source) -> None:
    """Copy every portal table from ``source`` into ``target`` in one transaction.

    Used for a far-away Postgres (Supabase): the sample data is built in a
    local in-memory database first, then each table is sent in a few large
    batches instead of thousands of single-row round trips.
    """
    referenced = {fk.column.table.name for table in PortalBase.metadata.sorted_tables
                  for fk in table.foreign_keys}
    with source.connect() as read, target.begin() as write:
        for table in PortalBase.metadata.sorted_tables:
            rows = [dict(row._mapping) for row in read.execute(table.select())]
            if not rows:
                continue
            existing = write.scalar(select(func.count()).select_from(table)) or 0
            if table.name == Setting.__tablename__:
                have = set(write.scalars(select(table.c.key)))
                rows = [r for r in rows if r["key"] not in have]
            elif table.name == Admin.__tablename__ and existing:
                continue  # keep the staff who already signed in
            elif existing:
                if table.name in referenced:
                    raise RuntimeError(f"{table.name} already has rows; run with --reset.")
                for row in rows:
                    row.pop("id", None)
            if rows:
                write.execute(table.insert(), rows)
        for table in PortalBase.metadata.sorted_tables:
            if target.dialect.name != "postgresql":
                break
            if "id" in table.c and isinstance(table.c.id.type, (BigInteger, Integer)):
                write.execute(text(
                    f"SELECT setval(pg_get_serial_sequence('{table.name}', 'id'), "
                    f"(SELECT COALESCE(MAX(id), 1) FROM {table.name}))"))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Seed the TCL Portal tables with sample data.")
    parser.add_argument("--reset", action="store_true",
                        help="Drop and recreate the portal_* tables first (sample data only).")
    parser.add_argument("--customers", type=int, default=120)
    args = parser.parse_args(argv)
    if not database_configured():
        print("DATABASE_URL is not set in .env, so there is nowhere to seed.")
        return 1
    engine = get_engine()
    if args.reset:
        PortalBase.metadata.drop_all(engine)
        portal_db._ready.clear()
    portal_db.ensure_tables()
    with Session(engine, expire_on_commit=False) as session:
        if session.scalar(select(func.count(Package.id))):
            print("The portal already has data. Run again with --reset to replace it.")
            return 1
    customers = max(10, min(args.customers, 2000))
    if engine.dialect.name == "postgresql":
        print("Building the sample data here, then sending it in a few batches...")
        local = create_engine("sqlite://", poolclass=StaticPool,
                              connect_args={"check_same_thread": False})
        PortalBase.metadata.create_all(local)
        with Session(local, expire_on_commit=False) as session:
            summary = seed(session, customers=customers)
        _copy_to(engine, local)
    else:
        with Session(engine, expire_on_commit=False) as session:
            summary = seed(session, customers=customers)
    for key, value in summary.items():
        print(f"{key.replace('_', ' ')}: {value}")
    if not _default_admin_subject():
        print("No admin subject in .env. New staff get the role in PORTAL_DEFAULT_ROLE (viewer if empty);")
        print("set PORTAL_SUPER_ADMINS to your Auth0 subject to sign in as the super admin.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
