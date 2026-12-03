"""Outgoing email. Provider is chosen by EMAIL_PROVIDER: none | smtp | brevo."""
import logging
import smtplib
from email.message import EmailMessage

import httpx

from app.config import settings

log = logging.getLogger("converso.email")


class EmailResult:
    def __init__(self, status: str, detail: str):
        self.status = status  # ok | skipped | error
        self.detail = detail


def send_email(to: str, subject: str, body: str) -> EmailResult:
    provider = settings.EMAIL_PROVIDER
    if provider == "none" or not to:
        return EmailResult("skipped", f"Email to {to or '(no address)'} not sent (EMAIL_PROVIDER=none)")
    if not settings.EMAIL_FROM:
        return EmailResult("error", "EMAIL_FROM is not configured")

    try:
        if provider == "smtp":
            _send_smtp(to, subject, body)
        elif provider == "brevo":
            _send_brevo(to, subject, body)
        else:
            return EmailResult("error", f"Unknown EMAIL_PROVIDER '{provider}'")
    except Exception as e:  # noqa: BLE001 — any provider failure is reported, never crashes the request
        log.exception("Email send failed")
        return EmailResult("error", f"Email to {to} failed: {e}")
    return EmailResult("ok", f"Email sent to {to} via {provider}")


def _send_smtp(to: str, subject: str, body: str) -> None:
    msg = EmailMessage()
    msg["From"] = f"{settings.EMAIL_FROM_NAME} <{settings.EMAIL_FROM}>"
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=15) as s:
        s.starttls()
        s.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
        s.send_message(msg)


def _send_brevo(to: str, subject: str, body: str) -> None:
    resp = httpx.post(
        "https://api.brevo.com/v3/smtp/email",
        headers={"api-key": settings.BREVO_API_KEY, "accept": "application/json"},
        json={
            "sender": {"name": settings.EMAIL_FROM_NAME, "email": settings.EMAIL_FROM},
            "to": [{"email": to}],
            "subject": subject,
            "textContent": body,
        },
        timeout=15,
    )
    if resp.status_code >= 300:
        raise RuntimeError(f"Brevo {resp.status_code}: {resp.text[:200]}")
