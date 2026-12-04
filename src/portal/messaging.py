"""SMS and email delivery for notifications.

Email goes out through SMTP when ``smtp_host`` is set in Settings. SMS goes to
the HTTPS gateway in Settings when one is set. Without a gateway the message is
only written to the message log with status ``logged``, so nothing is lost and
the log shows exactly what would have been sent.
"""

import json
import re
import smtplib
import urllib.request
from email.message import EmailMessage
from typing import Any

from sqlalchemy.orm import Session

from .common import get_settings
from .models import Customer, MessageLog
from .security import decrypt_secret

_PLACEHOLDER = re.compile(r"\{([a-z_]{2,30})\}")


def render(text: str, values: dict[str, Any]) -> str:
    return _PLACEHOLDER.sub(lambda m: str(values.get(m.group(1), m.group(0))), text or "")


def customer_values(customer: Customer, settings: dict[str, str],
                    extra: dict[str, Any] | None = None) -> dict[str, Any]:
    values = {
        "name": customer.full_name,
        "account_no": customer.account_no,
        "balance": f"{customer.balance:,.2f}",
        "company": settings.get("company_name", "TCL"),
        "phone": settings.get("company_phone", ""),
    }
    values.update(extra or {})
    return values


def _send_sms(settings: dict[str, str], to: str, body: str) -> tuple[str, str | None]:
    url = settings.get("sms_gateway_url", "").strip()
    if not url:
        return "logged", None
    key = decrypt_secret(settings.get("sms_api_key")) or ""
    request = urllib.request.Request(
        url,
        data=json.dumps({"to": to, "message": body}).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=6) as response:  # nosec: admin-set HTTPS URL
            return ("sent", None) if 200 <= response.status < 300 else (
                "failed", f"Gateway answered {response.status}")
    except Exception as error:  # noqa: BLE001
        return "failed", str(error)[:200]


def _send_email(settings: dict[str, str], to: str, subject: str,
                body: str) -> tuple[str, str | None]:
    host = settings.get("smtp_host", "").strip()
    if not host:
        return "logged", None
    message = EmailMessage()
    message["From"] = settings.get("smtp_from") or settings.get("company_email")
    message["To"] = to
    message["Subject"] = subject
    message.set_content(body)
    try:
        with smtplib.SMTP(host, int(settings.get("smtp_port") or 587), timeout=8) as smtp:
            smtp.starttls()
            user = settings.get("smtp_user", "")
            if user:
                smtp.login(user, decrypt_secret(settings.get("smtp_password")) or "")
            smtp.send_message(message)
        return "sent", None
    except Exception as error:  # noqa: BLE001
        return "failed", str(error)[:200]


def send(db: Session, *, channel: str, customer: Customer | None, recipient: str,
         subject: str | None, body: str, actor: str,
         settings: dict[str, str] | None = None) -> MessageLog:
    settings = settings or get_settings(db)
    if channel == "email":
        status, error = _send_email(settings, recipient, subject or settings["company_name"], body)
    else:
        status, error = _send_sms(settings, recipient, body)
    entry = MessageLog(
        channel=channel,
        recipient=recipient,
        customer_id=customer.id if customer else None,
        subject=subject,
        body=body,
        status=status,
        error=error,
        created_by=actor,
    )
    db.add(entry)
    return entry
