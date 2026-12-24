"""What every answer carries and every request must keep to, whatever part of the app it is for."""

import json
from typing import Any

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

MOST_BODY = 64 * 1024  # the longest thing the page sends is a day's orders, a few KB
MOST_LINE_BODY = 1_000_000  # LINE puts several events in one call

# The page and nothing else. Next.js writes its data into inline scripts, so those have to be allowed.
_PAGE = (
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; connect-src 'self' blob: data:; worker-src 'self' blob:; font-src 'self' data:; "
    "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
)
_NO_FRAME = "frame-ancestors 'none'"
_OWN_DOCS = ("/docs", "/redoc")  # FastAPI's pages bring their scripts from elsewhere


class Headers:
    """How long a browser may keep an answer, and what it may do with it."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path: str = scope["path"]

        async def with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                if path.startswith("/api/"):
                    headers.setdefault("Cache-Control", "no-store")
                elif path.startswith("/_next/static/") and message["status"] in (200, 206, 304):
                    # these files have a hash of what is in them in their names
                    headers["Cache-Control"] = "public, max-age=31536000, immutable"
                else:
                    # kept, but asked about each time: after a new version the old page asks for files now gone
                    headers["Cache-Control"] = "no-cache"
                html = headers.get("content-type", "").startswith("text/html") and not path.startswith(_OWN_DOCS)
                headers["Content-Security-Policy"] = _PAGE if html else _NO_FRAME
                headers["X-Content-Type-Options"] = "nosniff"
                headers["X-Frame-Options"] = "DENY"
                headers["Referrer-Policy"] = "same-origin"
            await send(message)

        await self.app(scope, receive, with_headers)


class BodyLimit:
    """Refuses a body that is too long with 413. It is counted as it comes, since a chunked one has no length."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"] in ("GET", "HEAD", "OPTIONS"):
            return await self.app(scope, receive, send)
        most = MOST_LINE_BODY if scope["path"].startswith("/api/line/") else MOST_BODY
        declared = dict(scope["headers"]).get(b"content-length", b"")
        if declared.isdigit() and int(declared) > most:
            return await _too_long(send)
        body = b""
        more = True
        while more:
            message = await receive()
            if message["type"] != "http.request":  # the caller has gone
                return None
            body += message.get("body", b"")
            if len(body) > most:
                return await _too_long(send)
            more = message.get("more_body", False)
        given = False

        async def again() -> Any:
            nonlocal given
            if given:
                return await receive()
            given = True
            return {"type": "http.request", "body": body, "more_body": False}

        await self.app(scope, again, send)


async def _too_long(send: Send) -> None:
    body = json.dumps({"detail": "ข้อมูลที่ส่งมายาวเกินไป"}, ensure_ascii=False).encode()
    headers = [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]
    await send({"type": "http.response.start", "status": 413, "headers": [*headers, (b"connection", b"close")]})
    await send({"type": "http.response.body", "body": body})
