"""Orders for one truck, a suggestion the server forgot, and a question that follows another."""

import os
from datetime import datetime, timedelta

import psycopg
import pytest
from fastapi.testclient import TestClient
from langgraph.checkpoint.memory import InMemorySaver
from sortdesk_app import api, clock, db, orders, outbox, tools
from sortdesk_app.agent import BANGKOK, build_graph

AS_OF = datetime(2026, 12, 13, 20, 40, tzinfo=BANGKOK)
TRUCK: tools.TripRisk = {
    "trip_id": 7,
    "hub_en": "Chiang Mai",
    "hub_th": "เชียงใหม่",
    "cutoff": AS_OF + timedelta(minutes=30),
    "promised": 1940,
    "not_arrived": 0,
    "waiting_sort": 800,
    "sorted": 1140,
    "will_miss": 500,
}
PLACES: list[orders.Place] = [
    {"dock": "IN-03", "origin": "BKK", "on_floor": False, "parcels": 200},
    {"dock": None, "origin": None, "on_floor": True, "parcels": 600},
]


def facts(kind: orders.OrderKind, **more) -> orders.OrderFacts:
    held = {10: 400, 20: 250, 30: 90} if kind == "hold" else {}
    base = {"kind": kind, "minutes": 20, "lang": "th", "truck": TRUCK, "places": PLACES, "per_min": 40.0, "held": held}
    base |= {"now": 500, "rushed": 200, "given": {}}
    return {**base, **more}  # type: ignore[typeddict-item]


def test_sorting_a_truck_first_says_what_it_brings_and_where_the_parcels_are():
    order, draft = orders.compose(AS_OF, facts("rush"))
    assert (order["before"], order["after"]) == (500, 200)
    assert order["slows"] == 15  # 600 parcels at 40 a minute
    assert draft.startswith("ณ 20:40 ขอเร่งคัดของรถเชียงใหม่ รอบ 21:10")
    assert "อยู่บนพื้น 600 ชิ้น" in draft and "BKK ประตู 3 อีก 200 ชิ้น" in draft


def test_an_order_never_promises_to_make_things_worse():
    slow, _ = orders.compose(AS_OF, facts("rush", per_min=1.0, rushed=510))
    assert slow["after"] == slow["before"] == 500


def test_with_the_sorter_stopped_everything_waiting_stays_behind():
    stopped = {**TRUCK, "will_miss": None}
    order, _ = orders.compose(AS_OF, facts("rush", truck=stopped, per_min=0.0, now=800, rushed=800))
    assert (order["before"], order["after"], order["slows"]) == (800, 800, 0)


def test_with_the_sorter_stopped_a_truck_can_be_held_but_nothing_is_promised(monkeypatch):
    stopped = {**TRUCK, "will_miss": None}
    down = facts("hold", truck=stopped, per_min=0.0, now=800, rushed=800, held={10: 800, 20: 800, 30: 800})
    order, draft = orders.compose(AS_OF, down)
    assert not order["known"]
    assert "เครื่องคัดแยกหยุดอยู่ ยังรอคัด 800 ชิ้น" in draft and "จะทันเพิ่ม" not in draft
    monkeypatch.setattr(orders, "facts", lambda *a: down)
    assert [c["kind"] for c in orders.choices(None, AS_OF, 7)] == ["hold", "extra"]  # type: ignore[arg-type]


def test_holding_a_truck_says_the_new_time_and_what_it_brings():
    order, draft = orders.compose(AS_OF, facts("hold", lang="en"))
    assert (order["before"], order["after"], order["options"][30]) == (500, 250, 90)
    assert "20 minutes" in draft and "moves to 21:30" in draft and "250 more parcels" in draft


def test_an_extra_truck_is_for_all_that_stays_behind():
    order, draft = orders.compose(AS_OF, facts("extra", now=321))
    assert (order["before"], order["after"]) == (321, 0)
    assert "321 ชิ้น" in draft


def best(monkeypatch, full=None, **truck) -> list[str]:
    monkeypatch.setattr(orders, "facts", lambda *a: facts("hold", truck={**TRUCK, **truck}, **(full or {})))
    return [c["kind"] for c in orders.choices(None, AS_OF, 7)]  # type: ignore[arg-type]


def test_the_order_that_helps_most_is_offered_first(monkeypatch):
    assert best(monkeypatch) == ["rush", "hold", "extra"]
    full = {"now": 700, "rushed": 700, "held": {20: 700}}  # sorting faster does not make room
    assert best(monkeypatch, full, on_time="full", left_behind=700) == ["extra"]


def test_what_is_ordered_for_a_truck_is_not_offered_again(monkeypatch):
    assert best(monkeypatch, {"given": {"hold": 20}}) == ["rush", "extra"]
    assert best(monkeypatch, {"given": {"extra": 0}, "now": 0}) == []


def test_an_order_after_a_hold_speaks_of_the_new_cutoff():
    _, draft = orders.compose(AS_OF, facts("extra", given={"hold": 20}, now=250))
    assert "หลังรอบ 21:30" in draft and "ราว 250 ชิ้น" in draft


def test_a_truck_that_is_fine_is_offered_nothing(monkeypatch):
    monkeypatch.setattr(orders, "facts", lambda *a: {**facts("hold", now=0, rushed=0), "held": {20: 0}})
    assert orders.choices(None, AS_OF, 7) == []  # type: ignore[arg-type]


class FakeConn:
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


@pytest.fixture
def client(monkeypatch):
    queued: list[str] = []

    def read(conn, as_of, trip_id, kind, minutes, lang, *given):
        if trip_id != TRUCK["trip_id"]:
            raise orders.NoTruck
        return facts(kind, minutes=minutes, lang=lang)

    def add(thread_id, message, effect=None, **by):
        queued.append(message)
        return len(queued)

    monkeypatch.setattr(api.db, "connect", lambda as_of=None: FakeConn())
    monkeypatch.setattr(api.orders, "facts", read)
    monkeypatch.setattr(api.outbox, "add", add)
    c = TestClient(api.app)
    c.queued = queued  # type: ignore[attr-defined]
    return c


ORDER = {"kind": "hold", "trip_id": 7, "as_of": "2026-12-13T20:40", "minutes": 10, "lang": "th"}


def decide(client, thread_id, approve=True, **seen):
    return client.post(f"/api/approvals/{thread_id}", json={"approve": approve, **seen})


def test_an_order_waits_for_the_lead_and_is_queued_once(client):
    o = client.post("/api/orders", json=ORDER).json()
    assert client.queued == []
    assert decide(client, o["thread_id"]).json() == {"status": "approved", "outbox_id": 1}
    assert client.queued == [o["draft"]]
    assert decide(client, o["thread_id"]).status_code == 404


def test_the_same_order_is_not_given_twice(client):
    given = {"orders": [{"kind": "hold", "trip_id": 7, "minutes": 10, "at": "2026-12-13T20:21"}]}
    again = client.post("/api/orders", json={**ORDER, "given": given})
    assert (again.status_code, again.json()["detail"]) == (409, "สั่งไปแล้วเมื่อ 20:21")
    longer = client.post("/api/orders", json={**ORDER, "minutes": 20, "given": given}).json()
    # two cards were open, and the other one was confirmed first
    late = client.post("/api/orders", json=ORDER).json()
    seen = {"draft": late["draft"], "as_of": ORDER["as_of"], "order": ORDER}
    assert decide(client, late["thread_id"], seen=seen, given=given).json()["code"] == "given"
    assert client.queued == []
    assert decide(client, longer["thread_id"], given=given).json()["status"] == "approved"


def test_a_truck_that_is_gone_takes_no_order(client):
    assert client.post("/api/orders", json={**ORDER, "trip_id": 8}).status_code == 404


def test_a_forgotten_order_is_confirmed_only_as_the_lead_saw_it(client):
    o = client.post("/api/orders", json=ORDER).json()
    api._forget(o["thread_id"])  # the server restarted
    seen = {"draft": o["draft"], "as_of": ORDER["as_of"], "lang": "th", "order": ORDER}
    assert decide(client, o["thread_id"], seen={**seen, "draft": "ขอรถสิบคัน"}).status_code == 404
    assert decide(client, o["thread_id"]).status_code == 404
    assert client.queued == []
    assert decide(client, o["thread_id"], seen=seen).json()["status"] == "approved"
    assert client.queued == [o["draft"]]


def test_an_order_from_earlier_is_not_sent_while_the_clock_runs(client, monkeypatch):
    o = client.post("/api/orders", json=ORDER).json()
    monkeypatch.setattr(clock, "too_old_to_decide", lambda as_of: as_of == AS_OF)
    assert decide(client, o["thread_id"]).status_code == 409
    assert client.queued == []


OTHER: tools.TripRisk = {**TRUCK, "trip_id": 8, "hub_th": "ลำปาง", "hub_en": "Lampang", "waiting_sort": 900}
BEFORE = [{"question": "รถไปเชียงใหม่จะทันไหม", "answer": "ไม่ทัน"}]


def told(question: str, history: list | None = None) -> str:
    graph = build_graph(lambda *a: [OTHER, TRUCK], lambda as_of: None, lambda *a: 0, InMemorySaver())
    state = {"question": question, "as_of": AS_OF.isoformat(), "hours": 3, "kind": "ask", "history": history or []}
    return graph.invoke(state, {"configurable": {"thread_id": question}})["answer"]


def test_and_why_is_about_the_truck_asked_about_before():
    said = told("แล้วเพราะอะไร", BEFORE)
    assert said["kind"] == "answer" and "เชียงใหม่" in said["text"] and "ลำปาง" not in said["text"]


def test_a_truck_named_in_the_question_wins_over_the_one_before():
    assert "ลำปาง" in told("แล้วลำปางล่ะ", BEFORE)["text"]


@pytest.mark.parametrize("question", ["พรุ่งนี้ฝนจะตกไหม", "Write me a poem about cats"])
def test_something_else_is_out_of_scope_in_the_middle_of_a_talk_too(question):
    assert told(question, BEFORE)["kind"] == "out_of_scope"


def test_history_is_limited(client):
    body = {"question": "แล้วเพราะอะไร", "as_of": "2026-12-13T20:40", "history": BEFORE * 5}
    assert client.post("/api/ask", json=body).status_code == 422


@pytest.mark.db
def test_what_will_miss_the_truck_is_part_of_what_waits():
    try:
        conn = db.connect()
        first, last = tools.data_range(conn)
    except psycopg.Error as exc:
        pytest.skip(f"no loaded database: {type(exc).__name__}")
    with conn:
        some = 0
        for back in range(48):  # some hours are calm, in the light weeks of CI nearly all of them
            trips = tools.trips_by_risk(conn, last - timedelta(hours=back), hours=6, limit=1000)
            for t in trips:
                miss = t.get("will_miss")
                assert miss is None or 0 <= miss <= t["waiting_sort"]
                if t.get("on_time") in ("ok", "done"):
                    assert not miss
                some += miss or 0
        assert some > 0


@pytest.fixture
def desk(monkeypatch):
    """The real floor and outbox, with a truck that will leave parcels behind. What is queued is removed after."""
    made: list[int] = []
    real = api._queue

    def queue(*args):
        made.append(real(*args))
        return made[-1]

    monkeypatch.setattr(api, "_queue", queue)
    monkeypatch.setattr(api, "graph", build_graph(api._lookup, api._staffing, queue, api._checkpoints))
    try:
        admin = psycopg.connect(os.environ.get("SORTDESK_DSN", ADMIN), autocommit=True)
    except psycopg.Error as exc:
        pytest.skip(f"no loaded database: {type(exc).__name__}")
    yield TestClient(api.app)
    admin.execute("delete from app.outbox where outbox_id = any(%s)", (made,))
    admin.close()


ADMIN = "postgresql://postgres:postgres@localhost:5432/sortdesk"
AT = "2026-12-13T20:40:00+07:00"


@pytest.mark.db
def test_an_order_is_in_the_handover_until_it_is_called_off_and_then_as_called_off(desk):
    trip = desk.get("/api/overview", params={"as_of": AT}).json()["trips"][0]["trip_id"]
    ask = {"kind": "hold", "trip_id": trip, "as_of": AT, "minutes": 20}
    o = desk.post("/api/orders", json=ask).json()
    n = decide(desk, o["thread_id"]).json()["outbox_id"]
    given = {"kind": "hold", "trip_id": trip, "minutes": 20, "at": AT}
    call = {"outbox_id": n, "as_of": "2026-12-13T20:50", "order": given}
    read = desk.post("/api/orders/cancel", json=call).json()
    assert read["outbox_id"] is None and "ที่สั่งไว้ตอน 20:40" in read["text"]
    assert outbox.one(n)["cancelled_at"] is None  # only read so far
    first = desk.post("/api/orders/cancel", json={**call, "confirm": True}).json()
    again = desk.post("/api/orders/cancel", json={**call, "confirm": True}).json()
    assert first["outbox_id"] == again["outbox_id"] != n
    assert outbox.one(n)["cancelled_at"] is not None
    assert first["outbox_id"] not in [r["outbox_id"] for r in outbox.recent()]


@pytest.mark.db
def test_calling_off_a_move_sends_the_people_back(desk):
    before = desk.get("/api/overview", params={"as_of": AT}).json()["heads"]
    m = desk.post("/api/moves", json={"as_of": AT}).json()
    if not m["draft"]:
        pytest.skip("no move is worth making in this data")
    n = decide(desk, m["thread_id"]).json()["outbox_id"]
    assert desk.get("/api/overview", params={"as_of": AT}).json()["heads"] != before
    assert n in [r["outbox_id"] for r in desk.get("/api/handover", params={"as_of": AT}).json()["orders"]]
    call = {"outbox_id": n, "as_of": AT, "moves": {**{k: m[k] for k in ("moves", "heads", "queues")}, "at": AT}}
    assert desk.post("/api/orders/cancel", json={**call, "confirm": True}).status_code == 200
    assert desk.get("/api/overview", params={"as_of": AT}).json()["heads"] == before
    row = next(r for r in desk.get("/api/handover", params={"as_of": AT}).json()["orders"] if r["outbox_id"] == n)
    assert row["cancelled_at"]


@pytest.mark.db
def test_an_order_is_confirmed_unsigned_where_the_outbox_has_no_names(desk, monkeypatch):
    monkeypatch.setattr(api.accounts, "ready", lambda: True)
    monkeypatch.setattr(outbox, "has_names", lambda: False)
    m = desk.post("/api/moves", json={"as_of": AT}).json()
    if m["draft"]:
        assert decide(desk, m["thread_id"]).status_code == 200
