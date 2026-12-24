"""Signing in, who an order goes under, and what only a manager may change."""

import json
import os

import psycopg
import pytest
from conftest import PASSWORD
from fastapi.testclient import TestClient
from sortdesk_app import accounts, api, outbox

ADMIN_DSN = os.environ.get("SORTDESK_DSN", "postgresql://postgres:postgres@localhost:5432/sortdesk")
AT = "2026-12-13T20:40"


def test_a_password_is_kept_only_as_a_salted_hash():
    one, two = accounts.hash_password(PASSWORD), accounts.hash_password(PASSWORD)
    assert one != two and PASSWORD not in one
    assert accounts.matches(PASSWORD, one)
    assert not accounts.matches(PASSWORD + " ", one)


def test_failed_tries_run_out_and_come_back():
    now = [0.0]
    tries = accounts.Tries(2, window=60, now=lambda: now[0])
    tries.failed("a")
    assert not tries.blocked("a")
    tries.failed("a")
    assert tries.blocked("a") and not tries.blocked("b")
    now[0] = 60
    assert not tries.blocked("a")


def test_an_unknown_kind_of_access_stops_the_app_instead_of_opening_it(monkeypatch):
    monkeypatch.setenv("SORTDESK_ACCESS", "member")
    with pytest.raises(ValueError):
        accounts.members_only()


def test_a_database_without_accounts_works_as_before(monkeypatch):
    monkeypatch.setattr(accounts, "ready", lambda: False)
    c = TestClient(api.app)
    assert c.get("/api/me").json() == {"sign_in": False, "anyone": False, "required": False, "hub": None, "user": None}
    assert c.post("/api/login", json={"username": "a", "password": "b"}).status_code == 401


def client_of(username: str, password: str = PASSWORD) -> TestClient:
    c = TestClient(api.app)
    r = c.post("/api/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return c


@pytest.mark.db
def test_signing_in_and_out(people):
    c = TestClient(api.app)
    assert c.get("/api/me").json()["user"] is None
    wrong = c.post("/api/login", json={"username": f"{people}.lead", "password": "wrong"})
    nobody = c.post("/api/login", json={"username": f"{people}.none", "password": "wrong"})
    assert (wrong.status_code, wrong.json()) == (nobody.status_code, nobody.json()) == (401, wrong.json())
    r = c.post("/api/login", json={"username": f" {people}.LEAD ", "password": PASSWORD})
    assert r.json()["name"] == "สมชาย" and "password" not in r.json()
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie and "secure" not in cookie
    assert c.get("/api/me").json()["user"]["username"] == f"{people}.lead"
    token = c.cookies[accounts.COOKIE]
    c.post("/api/logout")
    c.cookies.set(accounts.COOKIE, token)  # a copy of the cookie is worth nothing afterwards
    assert c.get("/api/me").json()["user"] is None


@pytest.mark.db
def test_the_cookie_is_for_https_only_behind_a_proxy(people):
    c = TestClient(api.app)
    said = {"username": f"{people}.lead", "password": PASSWORD}
    r = c.post("/api/login", json=said, headers={"X-Forwarded-Proto": "https"})
    assert "secure" in r.headers["set-cookie"].lower()


@pytest.mark.parametrize("text", ["half an emoji \ud83d", "nothing \0 there"])
def test_what_cannot_be_stored_is_refused_and_not_sent_back(text):
    c = TestClient(api.app)
    for what in ({"username": "a", "password": text}, {"username": text, "password": "b"}):
        # ascii: half a surrogate pair travels as an escape
        r = c.post("/api/login", content=json.dumps(what), headers={"content-type": "application/json"})
        assert r.status_code == 422
        assert "half" not in r.text and "nothing" not in r.text


@pytest.mark.db
def test_guessing_is_stopped(people):
    c = TestClient(api.app)
    for _ in range(10):
        assert c.post("/api/login", json={"username": f"{people}.lead", "password": "x"}).status_code == 401
    assert c.post("/api/login", json={"username": f"{people}.lead", "password": PASSWORD}).status_code == 429
    # the rest of the office, behind the same address, still gets in
    client_of(f"{people}.boss")


@pytest.mark.db
def test_one_address_cannot_try_names_without_end(people, monkeypatch):
    monkeypatch.setattr(api, "_tries_from", accounts.Tries(3))
    c = TestClient(api.app)
    for n in range(3):
        assert c.post("/api/login", json={"username": f"nobody{n}", "password": "x"}).status_code == 401
    assert c.post("/api/login", json={"username": f"{people}.lead", "password": PASSWORD}).status_code == 429


@pytest.mark.db
def test_the_page_knows_when_nobody_can_sign_in_yet(people):
    assert TestClient(api.app).get("/api/me").json()["anyone"] is True
    accounts._anyone = False
    with psycopg.connect(ADMIN_DSN, autocommit=True) as admin:
        admin.execute("update app.account set disabled = true where username like %s", (people + "%",))
    assert TestClient(api.app).get("/api/me").json()["anyone"] is False


@pytest.mark.db
def test_a_username_in_capitals_is_the_same_name_and_a_shown_name_can_be_put_right(people):
    boss = client_of(f"{people}.boss")
    new = {"username": f" {people.upper()}.New ", "name": "สมปอง", "password": PASSWORD}
    made = boss.post("/api/accounts", json=new)
    assert made.status_code == 201 and made.json()["username"] == f"{people}.new"
    who = client_of(f"{people.upper()}.NEW").get("/api/me").json()["user"]
    assert boss.patch(f"/api/accounts/{who['account_id']}", json={"name": "สมพงษ์"}).json()["name"] == "สมพงษ์"


@pytest.mark.db
def test_with_members_only_nothing_is_read_before_signing_in(people, monkeypatch):
    monkeypatch.setenv("SORTDESK_ACCESS", "members")
    c = TestClient(api.app)
    assert c.get("/api/me").json()["required"] is True
    for path in (f"/api/overview?as_of={AT}", "/api/outbox", f"/api/handover?as_of={AT}", "/api/clock"):
        assert c.get(path).status_code == 401, path
    assert c.post("/api/ask", json={"question": "?", "as_of": AT}).status_code == 401
    assert c.get("/api/health").status_code == 200
    assert client_of(f"{people}.lead").get("/api/outbox").status_code == 200


@pytest.mark.db
def test_only_a_manager_changes_accounts_and_the_hub(people):
    guest, lead, boss = TestClient(api.app), client_of(f"{people}.lead"), client_of(f"{people}.boss")
    new = {"username": f"{people}.new", "name": "ใหม่", "role": "lead", "password": PASSWORD}
    for c, status in ((guest, 401), (lead, 403)):
        assert c.get("/api/accounts").status_code == status
        assert c.post("/api/accounts", json=new).status_code == status
        assert c.patch("/api/accounts/1", json={"role": "manager"}).status_code == status
        assert c.put("/api/hub", json={"name": "x"}).status_code == status
    assert boss.post("/api/accounts", json=new).status_code == 201
    assert boss.post("/api/accounts", json=new).status_code == 409
    assert boss.post("/api/accounts", json={**new, "username": "a b"}).status_code == 422
    assert boss.post("/api/accounts", json={**new, "username": f"{people}.x", "password": "short"}).status_code == 422
    assert boss.put("/api/hub", json={"name": " ศูนย์วังน้อย "}).status_code == 200
    assert guest.get("/api/me").json()["hub"] == "ศูนย์วังน้อย"


@pytest.mark.db
def test_a_closed_account_is_out_at_once_and_a_manager_always_stays(people):
    lead, boss = client_of(f"{people}.lead"), client_of(f"{people}.boss")
    ids = {a["username"]: a["account_id"] for a in boss.get("/api/accounts").json()}
    mine, theirs = ids[f"{people}.boss"], ids[f"{people}.lead"]
    assert boss.patch(f"/api/accounts/{theirs}", json={"disabled": True}).status_code == 200
    assert lead.get("/api/me").json()["user"] is None
    assert boss.patch(f"/api/accounts/{mine}", json={"role": "lead"}).status_code == 409
    assert boss.patch(f"/api/accounts/{mine}", json={"disabled": True}).status_code == 409
    assert boss.get("/api/accounts").status_code == 200


@pytest.mark.db
def test_a_new_password_ends_the_other_sessions(people):
    here, there = client_of(f"{people}.lead"), client_of(f"{people}.lead")
    assert here.post("/api/me/password", json={"old": "wrong", "new": "another long one"}).status_code == 403
    assert here.post("/api/me/password", json={"old": PASSWORD, "new": "another long one"}).status_code == 200
    assert here.get("/api/me").json()["user"]["name"] == "สมชาย"
    assert there.get("/api/me").json()["user"] is None
    client_of(f"{people}.lead", "another long one")


@pytest.mark.db
def test_an_order_carries_the_name_of_who_confirmed_it(people):
    made = []

    def order(c: TestClient) -> str | None:
        trips = c.get("/api/overview", params={"as_of": AT}).json()["trips"]
        trip = next(t["trip_id"] for t in trips if (t.get("will_miss") or 0) > 0)
        asked = {"trip_id": trip, "kind": "hold", "minutes": 20, "as_of": AT, "lang": "th"}
        thread = c.post("/api/orders", json=asked).json()["thread_id"]
        made.append(c.post(f"/api/approvals/{thread}", json={"approve": True}).json()["outbox_id"])
        return next(r["ordered_by"] for r in c.get("/api/outbox").json() if r["outbox_id"] == made[-1])

    try:
        assert order(client_of(f"{people}.lead")) == "สมชาย"
        assert order(TestClient(api.app)) is None  # on the open demo anyone may order
    finally:
        with psycopg.connect(ADMIN_DSN) as admin:
            admin.execute("delete from app.outbox where outbox_id = any(%s)", (made,))


@pytest.mark.db
def test_the_agents_role_cannot_see_who_works_here(people):
    with api.db.connect() as conn, pytest.raises(psycopg.errors.InsufficientPrivilege):
        conn.execute("select * from app.account")


@pytest.mark.db
def test_the_apps_role_cannot_delete_an_account(people):
    with outbox.connect() as conn, pytest.raises(psycopg.errors.InsufficientPrivilege):
        conn.execute("delete from app.account")


@pytest.mark.db
def test_at_a_hub_with_members_an_order_counts_for_everyone(people, monkeypatch):
    def missed(c: TestClient) -> tuple[int, list]:
        got = c.post("/api/outcome", json={"as_of": AT}).json()
        return sum(t["missed"] or 0 for t in got["trucks"]), (got["given"] or {}).get("orders", [])

    monkeypatch.setenv("SORTDESK_ACCESS", "members")
    lead, boss = client_of(f"{people}.lead"), client_of(f"{people}.boss")
    with psycopg.connect(ADMIN_DSN, autocommit=True) as admin:
        first = admin.execute("select coalesce(max(outbox_id), 0) from app.outbox").fetchone()[0]
        try:
            trips = lead.get("/api/overview", params={"as_of": AT}).json()["trips"]
            truck = max(trips, key=lambda t: t.get("will_miss") or 0)
            asked = {"trip_id": truck["trip_id"], "kind": "extra", "as_of": AT, "lang": "th"}
            thread = lead.post("/api/orders", json=asked).json()["thread_id"]
            assert lead.post(f"/api/approvals/{thread}", json={"approve": True}).status_code == 200
            left, orders = missed(boss)
            assert orders[-1]["trip_id"] == truck["trip_id"]
            assert missed(lead) == (left, orders)
            earlier = boss.post("/api/outcome", json={"as_of": "2026-12-13T20:30"}).json()
            assert truck["trip_id"] not in [o["trip_id"] for o in earlier["given"]["orders"]]
            (given,) = [r for r in lead.get("/api/outbox").json() if r["outbox_id"] > first]
            call = {"outbox_id": given["outbox_id"], "as_of": AT, "confirm": True}
            assert boss.post("/api/orders/cancel", json=call).status_code == 200  # what the page says is not asked
            assert missed(lead)[1] == [] and len(lead.get("/api/outbox").json()) >= 1
            monkeypatch.setenv("SORTDESK_ACCESS", "open")
            assert missed(TestClient(api.app)) == (0, [])  # on the demo a visitor's orders stay their own
        finally:
            admin.execute("delete from app.outbox where outbox_id > %s", (first,))


@pytest.fixture
def last_shift():
    """The end of a shift no real note is about."""
    end = "2001-01-01T15:00:00+07:00"
    with psycopg.connect(ADMIN_DSN, autocommit=True) as admin:
        yield end
        admin.execute("delete from app.handover_note where shift_end = %s", (end,))


@pytest.mark.db
def test_a_note_reaches_the_next_lead_and_the_writer_sees_it_was_read(people, last_shift):
    lead, boss = client_of(f"{people}.lead"), client_of(f"{people}.boss")
    about = {"shift_end": last_shift}
    assert lead.get("/api/handover/note", params=about).json() is None
    wrote = lead.put("/api/handover/note", json={**about, "note": "ช่อง 4 มีเสียงดัง"}).json()
    got = boss.get("/api/handover/note", params=about).json()
    assert got == wrote and got["read_by"] is None
    boss.post("/api/handover/note/read", json={**about, "seen": got["written_at"]})
    read = lead.get("/api/handover/note", params=about).json()
    assert read["read_by"] == boss.get("/api/me").json()["user"]["name"]
    # a changed note has not been read
    again = lead.put("/api/handover/note", json={**about, "note": "ช่างมาแล้ว", "seen": read["written_at"]}).json()
    assert again["read_by"] is None
    boss.post("/api/handover/note/read", json={**about, "seen": got["written_at"]})
    assert lead.get("/api/handover/note", params=about).json()["read_by"] is None


@pytest.mark.db
def test_two_people_writing_at_once_do_not_wipe_each_other(people, last_shift):
    lead, boss = client_of(f"{people}.lead"), client_of(f"{people}.boss")
    first = lead.put("/api/handover/note", json={"shift_end": last_shift, "note": "หนึ่ง"})
    assert first.status_code == 200
    blind = boss.put("/api/handover/note", json={"shift_end": last_shift, "note": "สอง"})
    assert blind.status_code == 409
    assert lead.get("/api/handover/note", params={"shift_end": last_shift}).json()["note"] == "หนึ่ง"


@pytest.mark.db
def test_a_note_is_only_for_people_who_signed_in(people, last_shift):
    c = TestClient(api.app)
    assert c.get("/api/handover/note", params={"shift_end": last_shift}).status_code == 401
    assert c.put("/api/handover/note", json={"shift_end": last_shift, "note": "x"}).status_code == 401
