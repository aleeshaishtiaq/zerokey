"""TCL Portal API tests on a temporary SQLite database with a stubbed Auth0 identity."""

import os
from datetime import date, timedelta

import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from src.api.auth import require_authorized_claims
from src.api.main import app
from src.portal import db as portal_db
from src.portal.billing import run_billing
from src.portal.models import Customer, Invoice, Package, PortalBase
from src.portal.security import reset_rate_limits, verify_password
from src.portal.seed import seed

SUPER = {"sub": "auth0|super-admin", "name": "Areeba Admin"}
VIEWER = {"sub": "auth0|viewer-admin", "name": "Viewer"}


@pytest.fixture()
def client(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'portal.db'}"
    monkeypatch.setenv("DATABASE_URL", url)
    monkeypatch.setenv("PORTAL_SECRET_KEY", Fernet.generate_key().decode())
    monkeypatch.delenv("PORTAL_SUPER_ADMINS", raising=False)
    monkeypatch.delenv("AUTH0_ALLOWED_SUBJECTS", raising=False)
    reset_rate_limits()
    identity = {"claims": SUPER}
    app.dependency_overrides[require_authorized_claims] = lambda: identity["claims"]
    test_client = TestClient(app)
    test_client.identity = identity
    yield test_client
    app.dependency_overrides.clear()
    os.environ.pop("PORTAL_SUPER_ADMINS", None)
    portal_db._ready.discard(url)


@pytest.fixture()
def seeded(client):
    from sqlalchemy.orm import Session
    from src.data.database import get_engine

    os.environ["PORTAL_SUPER_ADMINS"] = SUPER["sub"]
    portal_db.ensure_tables()
    with Session(get_engine(), expire_on_commit=False) as session:
        seed(session, customers=30)
    client.get("/api/portal/me")
    return client


def _lookups(client):
    return client.get("/api/portal/lookups").json()


def _new_customer(client, **overrides):
    lookups = _lookups(client)
    body = {
        "full_name": "Hamza Qureshi",
        "cnic": "61101-7654321-3",
        "mobile": "0321-5551234",
        "email": "hamza@example.pk",
        "address": "Street 12, House 44, G-9 Markaz, Islamabad",
        "city": "Islamabad",
        "area_id": lookups["areas"][0]["id"] if lookups["areas"] else None,
        "package_id": lookups["packages"][0]["id"] if lookups["packages"] else 1,
        "pppoe_username": "hamza.qureshi.test",
        "mac_address": "aa:bb:cc:00:11:22",
        "status": "active",
        "billing_day": 1,
    }
    body.update(overrides)
    return client.post("/api/portal/customers", json=body)


def test_routes_need_a_signed_in_admin(tmp_path, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'x.db'}")
    app.dependency_overrides.clear()
    response = TestClient(app).get("/api/portal/customers")
    assert response.status_code in {401, 503}


def test_first_admin_is_super_admin_and_others_are_viewers(client, monkeypatch):
    monkeypatch.setenv("PORTAL_DEFAULT_ROLE", "viewer")
    me = client.get("/api/portal/me").json()
    assert me["role"] == "super_admin"
    assert "sub" not in me
    client.identity["claims"] = VIEWER
    viewer = client.get("/api/portal/me").json()
    assert viewer["role"] == "viewer"
    assert viewer["permissions"]["customers"] is False
    assert _new_customer(client).status_code == 403


def test_customer_create_masks_cnic_and_hashes_pppoe_password(seeded):
    response = _new_customer(seeded)
    assert response.status_code == 201, response.text
    body = response.json()
    password = body["pppoe_password"]
    customer = body["customer"]
    assert customer["cnic"] == "61101-*******-3"
    assert customer["mac_address"] == "AA:BB:CC:00:11:22"
    assert "pppoe_password_hash" not in customer
    from sqlalchemy.orm import Session
    from src.data.database import get_engine
    with Session(get_engine()) as session:
        row = session.get(Customer, customer["id"])
        assert row.pppoe_password_hash != password
        assert verify_password(password, row.pppoe_password_hash)
    revealed = seeded.get(f"/api/portal/customers/{customer['id']}?reveal=true").json()
    assert revealed["cnic"] == "61101-7654321-3"
    assert _new_customer(seeded, pppoe_username="other.user").status_code == 409


@pytest.mark.parametrize("field,value", [
    ("cnic", "6110-1234"), ("mobile", "92300123"), ("email", "not-an-email"),
    ("static_ip", "10.0.0.300"), ("mac_address", "zz:11"), ("city", "Quetta"),
    ("billing_day", 31), ("pppoe_username", "Bad User!"),
])
def test_customer_validation(seeded, field, value):
    response = _new_customer(seeded, **{field: value})
    assert response.status_code == 422


def test_list_is_paginated_sorted_searched_and_filtered(seeded):
    page = seeded.get("/api/portal/customers?page=1&page_size=7&sort=full_name").json()
    assert page["total"] == 30 and len(page["items"]) == 7 and page["pages"] == 5
    names = [item["full_name"] for item in page["items"]]
    assert names == sorted(names)
    first = page["items"][0]
    found = seeded.get("/api/portal/customers", params={"q": first["account_no"]}).json()
    assert found["total"] == 1
    active = seeded.get("/api/portal/customers?status=active&page_size=100").json()
    assert all(item["status"] == "active" for item in active["items"])
    bad_sort = seeded.get("/api/portal/customers?sort=password").json()
    assert bad_sort["total"] == 30
    assert all("*******" in item["cnic"] for item in page["items"])


def test_suspend_resume_terminate_and_actions(seeded):
    customer = _new_customer(seeded).json()["customer"]
    cid = customer["id"]
    assert seeded.post(f"/api/portal/customers/{cid}/suspend", json={"reason": "x"}).status_code == 422
    suspended = seeded.post(f"/api/portal/customers/{cid}/suspend", json={"reason": "Unpaid bill"})
    assert suspended.json()["status"] == "suspended"
    assert seeded.post(f"/api/portal/customers/{cid}/activate").json()["status"] == "active"
    packages = _lookups(seeded)["packages"]
    changed = seeded.post(f"/api/portal/customers/{cid}/change-package",
                          json={"package_id": packages[2]["id"]})
    assert changed.status_code == 200
    reset = seeded.post(f"/api/portal/customers/{cid}/reset-pppoe").json()
    assert len(reset["pppoe_password"]) == 12
    assert seeded.post(f"/api/portal/customers/{cid}/disconnect").status_code == 200
    terminated = seeded.post(f"/api/portal/customers/{cid}/terminate",
                             json={"reason": "Moved abroad"})
    assert terminated.json()["status"] == "terminated"
    again = seeded.post(f"/api/portal/customers/{cid}/activate")
    assert again.status_code == 409
    activity = seeded.get(f"/api/portal/customers/{cid}/activity").json()["items"]
    assert {"suspend", "terminate", "reset_pppoe"} <= {a["action"] for a in activity}
    assert seeded.delete(f"/api/portal/customers/{cid}").status_code == 204
    assert seeded.get(f"/api/portal/customers/{cid}").status_code == 404


def test_billing_cycle_payment_discount_refund_and_auto_suspend(client):
    from sqlalchemy.orm import Session
    from src.data.database import get_engine

    client.get("/api/portal/me")
    package = client.post("/api/portal/packages", json={
        "name": "Test 20", "speed_mbps": 20, "price": 3000}).json()
    area = client.post("/api/portal/areas", json={"name": "F-10", "city": "Islamabad"}).json()
    customer = _new_customer(client, package_id=package["id"], area_id=area["id"]).json()[
        "customer"]
    cid = customer["id"]
    today = date.today().replace(day=1)
    with Session(get_engine(), expire_on_commit=False) as session:
        result = run_billing(session, today=today)
        assert result["invoices_created"] == 1
        assert run_billing(session, today=today)["invoices_created"] == 0
        invoice = session.query(Invoice).filter_by(customer_id=cid).one()
        assert float(invoice.total) == 3000
        late = run_billing(session, today=today + timedelta(days=11))
        assert late["late_fees_added"] == 1
        suspended = run_billing(session, today=today + timedelta(days=26))
        assert suspended["suspended"] == 1
        assert session.get(Customer, cid).status == "suspended"

    detail = client.get(f"/api/portal/customers/{cid}").json()
    assert detail["balance"] == 3200 and detail["status"] == "suspended"

    discount = client.post("/api/portal/adjustments", json={
        "customer_id": cid, "kind": "discount", "amount": 200, "reason": "Loyalty discount"})
    assert discount.json()["balance"] == 3000
    payment = client.post("/api/portal/payments", json={
        "customer_id": cid, "amount": 3000, "method": "jazzcash", "reference": "JC123"})
    assert payment.status_code == 201, payment.text
    assert payment.json()["balance"] == 0
    assert payment.json()["customer_status"] == "active"
    invoices = client.get(f"/api/portal/customers/{cid}/invoices").json()["items"]
    assert invoices[0]["status"] == "paid"
    receipt = client.get(f"/api/portal/payments/{payment.json()['id']}").json()
    assert receipt["company"]["company_name"].startswith("TCL")

    too_much = client.post("/api/portal/refunds", json={
        "payment_id": payment.json()["id"], "amount": 5000, "method": "cash",
        "reason": "Duplicate payment"})
    assert too_much.status_code == 422
    refund = client.post("/api/portal/refunds", json={
        "payment_id": payment.json()["id"], "amount": 500, "method": "cash",
        "reason": "Overcharged"})
    assert refund.json()["balance"] == 500
    assert client.post("/api/portal/payments", json={
        "customer_id": cid, "amount": -5, "method": "cash"}).status_code == 422
    statement = client.get(f"/api/portal/customers/{cid}/statement").json()
    assert len(statement["lines"]) == 2


def test_dashboard_search_reports_and_csv(seeded):
    dashboard = seeded.get("/api/portal/dashboard").json()
    assert dashboard["kpis"]["customers_total"] == 30
    assert len(dashboard["revenue"]) == 6
    assert len(dashboard["usage"]) == 14
    customer = seeded.get("/api/portal/customers?page_size=1").json()["items"][0]
    results = seeded.get("/api/portal/search", params={"q": customer["mobile"]}).json()
    assert any(item["id"] == customer["id"] for item in results["customers"])
    assert seeded.get("/api/portal/search?q=a").status_code == 422
    for name in ("revenue", "payments", "outstanding", "customers", "tickets", "technicians",
                 "usage"):
        report = seeded.get(f"/api/portal/reports/{name}")
        assert report.status_code == 200, (name, report.text)
        assert report.json()["columns"]
    csv = seeded.get("/api/portal/reports/customers?format=csv")
    assert csv.headers["content-type"].startswith("text/csv")
    assert "attachment" in csv.headers["content-disposition"]
    assert csv.text.splitlines()[0].lstrip("\ufeff").startswith("Account,Customer")
    assert seeded.get("/api/portal/reports/secret").status_code == 404


def test_tickets_jobs_network_resellers_and_notifications(seeded):
    lookups = _lookups(seeded)
    customer = seeded.get("/api/portal/customers?status=active&page_size=1").json()["items"][0]
    ticket = seeded.post("/api/portal/tickets", json={
        "customer_id": customer["id"], "subject": "No internet since morning",
        "category": "no_internet", "priority": "urgent", "message": "Red light on router"})
    assert ticket.status_code == 201, ticket.text
    tid = ticket.json()["id"]
    updated = seeded.patch(f"/api/portal/tickets/{tid}", json={
        "status": "in_progress", "technician_id": lookups["technicians"][0]["id"]}).json()
    assert updated["status"] == "in_progress" and updated["technician"]
    assert seeded.post(f"/api/portal/tickets/{tid}/messages",
                       json={"body": "Technician on the way"}).status_code == 201
    job = seeded.post("/api/portal/jobs", json={
        "customer_id": customer["id"], "ticket_id": tid, "kind": "repair",
        "technician_id": lookups["technicians"][0]["id"],
        "scheduled_for": "2026-12-05T11:00:00"}).json()
    assert seeded.post(f"/api/portal/jobs/{job['id']}/materials", json={
        "item": "Fast connector", "quantity": 2, "unit_cost": 150}).status_code == 201
    done = seeded.patch(f"/api/portal/jobs/{job['id']}", json={"status": "completed"}).json()
    assert done["status"] == "completed" and done["completed_at"]

    device = seeded.post("/api/portal/devices", json={
        "name": "ISB-OLT-99", "kind": "olt", "ip_address": "10.99.0.1",
        "api_key": "super-secret-key"})
    assert device.status_code == 201, device.text
    assert device.json()["api_key"] == "••••••••"
    assert "super-secret-key" not in device.text
    assert seeded.post("/api/portal/devices", json={
        "name": "Bad", "kind": "olt", "ip_address": "999.1.1.1"}).status_code == 422
    pool = seeded.post("/api/portal/ip-pools", json={
        "name": "Overlap", "network": "100.65.0.0/24", "gateway": "100.65.0.1"})
    assert pool.status_code == 409
    alert = seeded.get("/api/portal/alerts?status=active").json()["items"][0]
    assert seeded.patch(f"/api/portal/alerts/{alert['id']}",
                        json={"status": "resolved"}).json()["status"] == "resolved"

    reseller = seeded.get("/api/portal/resellers").json()["items"][0]
    recharge = seeded.post(f"/api/portal/resellers/{reseller['id']}/recharge",
                           json={"amount": 10000, "method": "bank_transfer"})
    assert recharge.json()["balance"] == reseller["balance"] + 10000

    template = seeded.get("/api/portal/templates?channel=sms").json()["items"][0]
    sent = seeded.post("/api/portal/notifications/send", json={
        "channel": "sms", "audience": "selected", "customer_ids": [customer["id"]],
        "template_id": template["id"]}).json()
    assert sent == {"recipients": 1, "sent": 0, "logged": 1, "failed": 0, "skipped": 0}
    log = seeded.get("/api/portal/notifications/log?channel=sms").json()["items"][0]
    assert "{name}" not in log["body"]


def test_settings_keep_secrets_encrypted_and_hidden(seeded):
    saved = seeded.put("/api/portal/settings", json={
        "late_fee": 300, "auto_suspend": False, "smtp_password": "mail-pass-123"})
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["late_fee"] == "300" and body["auto_suspend"] == "false"
    assert body["smtp_password"] == "" and body["secrets_set"]["smtp_password"] is True
    assert "mail-pass-123" not in saved.text
    assert seeded.put("/api/portal/settings", json={"tax_pct": 90}).status_code == 422
    assert seeded.put("/api/portal/settings", json={"unknown": 1}).status_code == 422


def test_unknown_ids_return_404_and_rate_limit(seeded):
    assert seeded.get("/api/portal/customers/999999").status_code == 404
    assert seeded.get("/api/portal/invoices/999999").status_code == 404
    assert seeded.patch("/api/portal/tickets/999999", json={"status": "open"}).status_code == 404
    from src.portal import security
    original = security._WRITE_LIMIT
    security._WRITE_LIMIT = 2
    try:
        codes = [seeded.post("/api/portal/customers/1/notes", json={"body": "hi"}).status_code
                 for _ in range(3)]
    finally:
        security._WRITE_LIMIT = original
    assert codes[-1] == 429


def test_seed_has_pakistani_sample_data(seeded):
    from sqlalchemy.orm import Session
    from src.data.database import get_engine
    with Session(get_engine()) as session:
        cities = {c.city for c in session.query(Customer)}
        assert cities <= {"Islamabad", "Rawalpindi", "Lahore", "Karachi"}
        assert session.query(Package).count() >= 6
        assert all(c.mobile.startswith("03") for c in session.query(Customer))
    assert os.environ["DATABASE_URL"].startswith("sqlite")
    assert PortalBase.metadata.tables


def test_complaint_with_team_visit_and_customer_service_role(seeded, monkeypatch):
    lookups = _lookups(seeded)
    monkeypatch.setenv("PORTAL_DEFAULT_ROLE", "support")
    seeded.identity["claims"] = {"sub": "auth0|customer-service", "name": "Desk Agent"}
    me = seeded.get("/api/portal/me").json()
    assert me["role"] == "support"
    assert me["permissions"]["tickets"] and me["permissions"]["jobs"]
    assert not me["permissions"]["settings"] and not me["permissions"]["delete"]
    customer = seeded.get("/api/portal/customers?status=active&page_size=1").json()["items"][0]
    missing_time = seeded.post("/api/portal/tickets", json={
        "customer_id": customer["id"], "subject": "Fibre cut outside house",
        "category": "repair_request", "schedule_visit": True})
    assert missing_time.status_code == 422
    created = seeded.post("/api/portal/tickets", json={
        "customer_id": customer["id"], "subject": "Fibre cut outside house",
        "category": "repair_request", "priority": "high",
        "technician_id": lookups["technicians"][0]["id"], "schedule_visit": True,
        "visit_kind": "team_visit", "visit_at": "2026-12-06T11:00:00+05:00"})
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["job_no"].startswith("JOB-") and body["status"] == "in_progress"
    jobs = seeded.get("/api/portal/jobs", params={"q": body["job_no"]}).json()["items"]
    assert jobs[0]["kind"] == "team_visit" and jobs[0]["ticket_id"] == body["id"]
    assert seeded.put("/api/portal/settings", json={"late_fee": 1}).status_code == 403
    assert seeded.delete(f"/api/portal/customers/{customer['id']}").status_code == 403


def test_connection_request_visit_and_activation(seeded):
    lookups = _lookups(seeded)
    body = {
        "full_name": "Maryam Qureshi", "cnic": "37405-1112223-4", "mobile": "0333-1234567",
        "address": "House 9, Street 3, Satellite Town", "city": "Rawalpindi",
        "package_id": lookups["packages"][1]["id"], "visit_kind": "survey",
        "visit_at": "2026-12-07T15:00:00+05:00",
        "technician_id": lookups["technicians"][0]["id"], "notes": "Wants fibre on first floor",
    }
    created = seeded.post("/api/portal/connection-requests", json=body)
    assert created.status_code == 201, created.text
    customer = created.json()["customer"]
    assert customer["status"] == "pending" and customer["pppoe_username"] == "maryam.qureshi"
    assert created.json()["job_no"].startswith("JOB-")
    again = seeded.post("/api/portal/connection-requests", json=body)
    assert again.status_code == 409
    requests = seeded.get("/api/portal/connection-requests",
                          params={"q": "Maryam"}).json()["items"]
    assert requests[0]["visit"]["kind"] == "survey"
    activated = seeded.post(f"/api/portal/customers/{customer['id']}/activate").json()
    assert activated["status"] == "active" and len(activated["pppoe_password"]) == 12
    assert seeded.post("/api/portal/connection-requests",
                       json={**body, "cnic": "123"}).status_code == 422


def test_password_change_request_is_audited(client):
    me = client.get("/api/portal/me").json()
    assert me["sign_in"]
    assert "sub" not in me
    assert client.post("/api/portal/me/password-change").json() == {"recorded": True}
    log = client.get("/api/portal/audit").json()
    items = log["items"] if isinstance(log, dict) else log
    assert any(row["action"] == "password_change" for row in items)


def test_secret_key_falls_back_to_the_database_url(monkeypatch):
    from src.portal import security
    monkeypatch.delenv("PORTAL_SECRET_KEY", raising=False)
    monkeypatch.setenv("DATABASE_URL", "postgresql://user:pw@host/db")
    token = security.encrypt_secret("router-pass")
    assert security.decrypt_secret(token) == "router-pass"
    monkeypatch.delenv("DATABASE_URL", raising=False)
    with pytest.raises(security.HTTPException):
        security.encrypt_secret("x")


def test_server_error_keeps_cors_headers(client, monkeypatch):
    from src.portal import api_core

    def broken(admin):
        raise RuntimeError("boom")

    monkeypatch.setattr(api_core, "_admin_out", broken)
    response = client.get("/api/portal/me", headers={"Origin": "https://zerokey-2fvk.vercel.app"})
    assert response.status_code == 500
    assert "RuntimeError" in response.json()["detail"]
    assert response.headers.get("access-control-allow-origin") == "https://zerokey-2fvk.vercel.app"


def test_seed_keeps_what_the_live_portal_already_wrote(client):
    from sqlalchemy.orm import Session
    from src.data.database import get_engine

    me = client.get("/api/portal/me").json()  # first sign-in: super admin
    assert me["role"] == "super_admin"
    client.get("/api/portal/dashboard")  # writes billing_last_run
    with Session(get_engine(), expire_on_commit=False) as session:
        summary = seed(session, customers=30)
    assert summary
    assert client.get("/api/portal/me").json()["role"] == "super_admin"
    assert client.get("/api/portal/customers").json()["total"] >= 30


def test_seed_copies_in_batches_and_keeps_existing_rows(client):
    from sqlalchemy import create_engine, select
    from sqlalchemy.orm import Session
    from sqlalchemy.pool import StaticPool
    from src.data.database import get_engine
    from src.portal import seed as seed_module
    from src.portal.models import AuditLog, Customer, PortalBase

    client.get("/api/portal/me")  # live staff member and settings already exist
    client.get("/api/portal/dashboard")
    client.post("/api/portal/me/password-change")  # an audit row too
    local = create_engine("sqlite://", poolclass=StaticPool,
                          connect_args={"check_same_thread": False})
    PortalBase.metadata.create_all(local)
    with Session(local, expire_on_commit=False) as session:
        seed(session, customers=30)
    seed_module._copy_to(get_engine(), local)
    assert client.get("/api/portal/me").json()["role"] == "super_admin"
    assert client.get("/api/portal/customers").json()["total"] >= 30
    with Session(get_engine()) as session:
        assert session.scalars(select(Customer)).first() is not None
        actions = set(session.scalars(select(AuditLog.action)))
    assert "password_change" in actions
