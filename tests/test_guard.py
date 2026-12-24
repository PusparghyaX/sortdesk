"""What every answer carries, and what no request may do."""

import pytest
from fastapi.testclient import TestClient
from sortdesk_app import api, guard
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse
from starlette.routing import Route

TOO_LONG = b"x" * (guard.MOST_BODY + 1)


async def length(request: Request) -> JSONResponse:
    return JSONResponse({"got": len(await request.body())})


@pytest.fixture
def site():
    page = Route("/{path:path}", lambda _: HTMLResponse("<p>"))
    app = Starlette(routes=[Route("/api/ask", length, methods=["POST"]), page])
    return TestClient(guard.Headers(guard.BodyLimit(app)))


def test_a_new_version_is_seen_at_once_and_the_rest_is_kept(site):
    assert site.get("/handover/").headers["cache-control"] == "no-cache"
    assert "immutable" in site.get("/_next/static/chunks/a.js").headers["cache-control"]
    assert site.post("/api/ask").headers["cache-control"] == "no-store"


def test_the_page_cannot_be_framed_or_load_from_elsewhere(site):
    got = site.get("/").headers
    policy = got["content-security-policy"]
    assert "frame-ancestors 'none'" in policy and "default-src 'self'" in policy
    assert got["x-content-type-options"] == "nosniff" and got["referrer-policy"] == "same-origin"


def test_a_long_body_is_refused_however_it_comes(site):
    assert site.post("/api/ask", content=b"x" * guard.MOST_BODY).json() == {"got": guard.MOST_BODY}
    assert site.post("/api/ask", content=TOO_LONG).status_code == 413
    pieces = site.post("/api/ask", content=iter([TOO_LONG[:40_000], TOO_LONG[40_000:]]))
    assert pieces.status_code == 413 and "detail" in pieces.json()
    assert pieces.headers["x-content-type-options"] == "nosniff"


def test_the_app_itself_has_both_and_answers_a_wrong_address_in_json():
    c = TestClient(api.app)
    assert c.post("/api/orders", content=TOO_LONG).status_code == 413
    wrong = c.get("/api/nothing")
    assert wrong.status_code == 404 and wrong.json()["detail"] and wrong.headers["cache-control"] == "no-store"


def test_a_refused_form_does_not_repeat_what_was_typed():
    r = TestClient(api.app).post("/api/login", json={"username": "a", "password": "secret" * 100})
    assert r.status_code == 422 and "secret" not in r.text and r.json()["detail"][0]["loc"] == ["body", "password"]
