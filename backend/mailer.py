import json
from urllib.request import Request, urlopen

from .settings import Settings


def send_email(settings: Settings, to: str, subject: str, body: str) -> None:
    message = {"from": settings.email_from, "to": [to], "subject": subject, "text": body}
    if settings.resend_api_key:
        request = Request(
            "https://api.resend.com/emails",
            data=json.dumps(message).encode(),
            headers={"Authorization": f"Bearer {settings.resend_api_key}", "Content-Type": "application/json", "User-Agent": "cashflow-simulator"},
        )
        with urlopen(request, timeout=10):
            return
    with open(settings.email_outbox, "a", encoding="utf-8") as outbox:
        outbox.write(json.dumps(message) + "\n")
