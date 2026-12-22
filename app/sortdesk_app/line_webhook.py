"""The LINE chat without n8n: checks a webhook call really is from LINE, and sends the replies.

n8n does the same work in `make line`. The online demo uses this instead, because n8n needs more
memory than a free 512 MB service has. It only replies to what someone wrote to the bot; it can't
push a message on its own.
"""

import base64
import hashlib
import hmac
import logging
import os
import threading
from collections import OrderedDict
from collections.abc import Callable
from typing import Any

import httpx

from .agent import lang_of

log = logging.getLogger(__name__)

LINE_API = "https://api.line.me"
REPLY_TIMEOUT_S = 10
REMEMBERED_EVENTS = 1000
BUSY = {
    "th": "ตอนนี้ sortdesk ยังตอบไม่ได้ ลองถามใหม่อีกครั้งในอีกสักครู่ครับ",
    "en": "sortdesk can't answer right now. Please ask again in a moment.",
}


def signed_by_line(secret: str, body: bytes, signature: str | None) -> bool:
    """LINE signs the raw body with the channel secret: base64(HMAC-SHA256(secret, body))."""
    expected = base64.b64encode(hmac.new(secret.encode(), body, hashlib.sha256).digest())
    return hmac.compare_digest(expected, (signature or "").encode())


class Seen:
    """The webhook events already taken, so an event LINE delivers twice gets one reply."""

    def __init__(self, size: int = REMEMBERED_EVENTS) -> None:
        self._ids: OrderedDict[str, None] = OrderedDict()
        self._size = size
        self._lock = threading.Lock()

    def first_time(self, event_id: str | None) -> bool:
        if not event_id:
            return True
        with self._lock:
            if event_id in self._ids:
                return False
            self._ids[event_id] = None
            if len(self._ids) > self._size:
                self._ids.popitem(last=False)
            return True

    def forget(self, event_id: str | None) -> None:
        """The reply did not reach LINE, so take the event again if LINE delivers it again."""
        with self._lock:
            self._ids.pop(event_id or "", None)


def _call(path: str, token: str, body: dict[str, Any]) -> bool:
    url = (os.environ.get("LINE_API_URL") or LINE_API).rstrip("/") + path
    response = httpx.post(url, json=body, headers={"Authorization": f"Bearer {token}"}, timeout=REPLY_TIMEOUT_S)
    if response.is_error:
        # LINE says which field it refused; its answer never repeats the token
        log.warning("LINE refused %s: %s %s", path, response.status_code, response.text[:500])
    return not response.is_error


def reply_to(
    event: dict[str, Any], token: str, answer: Callable[[dict[str, Any]], list[dict[str, Any]]], seen: Seen
) -> None:
    """Answer one event. `answer` gives the messages to send; none means stay quiet."""
    reply_token = event.get("replyToken")
    source = event.get("source") or {}
    asked = event.get("type") == "message"
    try:
        if asked and source.get("type") == "user" and source.get("userId"):
            _call("/v2/bot/chat/loading/start", token, {"chatId": source["userId"], "loadingSeconds": 30})
    except httpx.HTTPError as exc:  # only the typing dots; the answer still matters
        log.warning("could not show typing on LINE: %s", type(exc).__name__)
    try:
        messages = answer(event)
    except Exception:
        log.exception("could not answer a LINE event")
        text = (event.get("message") or {}).get("text") or ""
        messages = [{"type": "text", "text": BUSY[lang_of(text) if text else "th"]}] if asked else []
    if not messages or not reply_token:
        return
    try:
        sent = _call("/v2/bot/message/reply", token, {"replyToken": reply_token, "messages": messages})
    except httpx.HTTPError as exc:
        log.warning("could not reply on LINE: %s", type(exc).__name__)
        sent = False
    if not sent:
        seen.forget(event.get("webhookEventId"))
