"""Orders for one truck, a suggestion the server forgot, and a question that follows another."""

from datetime import datetime, timedelta

import psycopg
import pytest
from fastapi.testclient import TestClient
from langgraph.checkpoint.memory import InMemorySaver
from sortdesk_app import api, clock, db, orders, tools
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
    return {**base, **more}  # type: ignore[typeddict-item]


def test_sorting_a_truck_first_saves_only_what_is_on_the_floor():
    order, draft = orders.compose(AS_OF, facts("rush"))
    assert (order["before"], order["after"]) == (500, 200)  # 200 are still on an inbound truck
    assert order["slows"] == 15  # 600 parcels at 40 a minute
    assert draft.startswith("ณ 20:40 ขอเร่งคัดของรถไปเชียงใหม่ ตัดรอบ 21:10")
    assert "อยู่บนพื้น 600 ชิ้น" in draft and "BKK ประตู 3 อีก 200 ชิ้น" in draft


def test_an_order_never_promises_to_make_things_worse():
    slow, _ = orders.compose(AS_OF, facts("rush", per_min=1.0))
    assert slow["after"] == slow["before"] == 500


def test_with_the_sorter_stopped_everything_waiting_stays_behind():
    stopped = {**TRUCK, "will_miss": None}
    order, _ = orders.compose(AS_OF, facts("rush", truck=stopped, per_min=0.0))
    assert (order["before"], order["after"], order["slows"]) == (800, 800, 0)


def test_with_the_sorter_stopped_a_truck_can_be_held_but_nothing_is_promised(monkeypatch):
    stopped = {**TRUCK, "will_miss": None}
    down = facts("hold", truck=stopped, per_min=0.0, held={10: 800, 20: 800, 30: 800})
    order, draft = orders.compose(AS_OF, down)
    assert not order["known"]
    assert "เครื่องคัดแยกหยุดอยู่ ยังรอคัด 800 ชิ้น" in draft and "ทันรถเพิ่ม" not in draft
    monkeypatch.setattr(orders, "facts", lambda *a: down)
    assert [c["kind"] for c in orders.choices(None, AS_OF, 7)] == ["hold", "extra"]  # type: ignore[arg-type]


def test_holding_a_truck_says_the_new_time_and_what_it_brings():
    order, draft = orders.compose(AS_OF, facts("hold", lang="en"))
    assert (order["before"], order["after"], order["options"][30]) == (500, 250, 90)
    assert "20 minutes" in draft and "moves to 21:30" in draft and "250 more parcels" in draft


def test_an_extra_truck_is_for_what_does_not_fit_when_that_is_more():
    order, draft = orders.compose(AS_OF, facts("extra", truck={**TRUCK, "will_miss": 0, "left_behind": 321}))
    assert (order["before"], order["after"]) == (321, 0)
    assert "321 ชิ้น" in draft


def best(monkeypatch, **truck) -> list[str]:
    monkeypatch.setattr(orders, "facts", lambda *a: facts("hold", truck={**TRUCK, **truck}))
    return [c["kind"] for c in orders.choices(None, AS_OF, 7)]  # type: ignore[arg-type]


def test_the_order_that_helps_most_is_offered_first(monkeypatch):
    assert best(monkeypatch) == ["rush", "hold", "extra"]
    assert best(monkeypatch, on_time="full", left_behind=700)[0] == "extra"  # sorting faster does not make room


def test_a_truck_that_is_fine_is_offered_nothing(monkeypatch):
    monkeypatch.setattr(orders, "facts", lambda *a: {**facts("hold", truck={**TRUCK, "will_miss": 0}), "held": {20: 0}})
    assert orders.choices(None, AS_OF, 7) == []  # type: ignore[arg-type]


class FakeConn:
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


@pytest.fixture
def client(monkeypatch):
    queued: list[str] = []

    def read(conn, as_of, trip_id, kind, minutes, lang):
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
