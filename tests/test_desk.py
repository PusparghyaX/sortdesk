"""What the page asks for on top of the agent's tools, and an answer about the truck that was named."""

from datetime import datetime, timedelta

import psycopg
import pytest
from fastapi.testclient import TestClient
from langgraph.checkpoint.memory import InMemorySaver
from sortdesk_app import api, db, desk, tools
from sortdesk_app.agent import BANGKOK, answer, build_graph

AS_OF = datetime(2026, 12, 13, 20, 40, tzinfo=BANGKOK)


def truck(trip_id: int, th: str, en: str, minutes: int, **more) -> tools.TripRisk:
    base = {"promised": 900, "not_arrived": 0, "waiting_sort": 40, "sorted": 860, "on_time": "late", "causes": []}
    cutoff = AS_OF + timedelta(minutes=minutes)
    by = cutoff + timedelta(minutes=30)
    return {"trip_id": trip_id, "hub_th": th, "hub_en": en, "cutoff": cutoff, "sorted_by": by, **base, **more}


SOON = [
    truck(1, "อุตรดิตถ์", "Uttaradit", 20),
    truck(2, "ตาก", "Tak", 30, waiting_sort=77),
    truck(3, "เชียงใหม่", "Chiang Mai", 40, waiting_sort=335),
    truck(4, "เชียงใหม่", "Chiang Mai", 160, waiting_sort=512),
]
LATER = truck(5, "ชลบุรี", "Chon Buri", 195, waiting_sort=1357)


def told(question: str) -> str:
    def lookup(as_of, hours, limit):
        return [t for t in [*SOON, LATER] if t["cutoff"] <= as_of + timedelta(hours=hours)][:limit]

    graph = build_graph(lookup, lambda as_of: None, lambda *a: 0, InMemorySaver())
    state = {"question": question, "as_of": AS_OF.isoformat(), "hours": 3, "kind": "ask"}
    return graph.invoke(state, {"configurable": {"thread_id": question}})["answer"]["text"]


@pytest.mark.parametrize(
    "question, names, number",
    [
        ("รถเที่ยวไหนเสี่ยงออกไม่ทันรอบ", "ที่เสี่ยงที่สุดคือรถไปอุตรดิตถ์", "40"),
        ("ทำไมรถไปเชียงใหม่ รอบ 21:20 ถึงไม่ทัน", "รถไปเชียงใหม่ ตัดรอบ 21:20", "335"),
        ("ทำไมรถไปเชียงใหม่ รอบ 23:20 ถึงไม่ทัน", "รถไปเชียงใหม่ ตัดรอบ 23:20", "512"),  # two trucks go there
        ("ทำไมรถไปตาก รอบ 21:10 ถึงไม่ทัน", "รถไปตาก ตัดรอบ 21:10", "77"),
        ("Why is the 21:20 truck to Chiang Mai going to miss its cut-off?", "the 21:20 truck to Chiang Mai has", "335"),
        ("รถไปชลบุรีจะทันไหม", "รถไปชลบุรี ตัดรอบ 23:55", "1,357"),  # past the usual three hours
    ],
)
def test_the_fixed_answer_is_about_the_truck_in_the_question(question, names, number):
    text = told(question)
    assert names in text and number in text


def test_a_named_truck_that_makes_it_is_not_called_at_risk():
    fine = truck(3, "เชียงใหม่", "Chiang Mai", 40, on_time="ok")
    assert "คาดว่าทันรอบ" in answer("รถไปเชียงใหม่จะทันไหม", AS_OF, [fine])["text"]
    assert "expected to make" in answer("Will the truck to Chiang Mai make it?", AS_OF, [fine])["text"]


# ---- against a loaded database ----


@pytest.fixture(scope="module")
def conn():
    try:
        c = db.connect()
        c.execute("select 1 from kpi.truck limit 1")
    except psycopg.Error as exc:
        pytest.skip(f"no loaded database: {type(exc).__name__}")
    yield c
    c.close()


@pytest.mark.db
def test_a_loading_truck_is_past_its_cutoff_and_has_not_left(conn):
    trucks = desk.loading_trucks(conn, AS_OF)
    assert trucks
    due = {t["trip_id"] for t in tools.trips_at_risk(conn, AS_OF, limit=1000)}
    for t in trucks:
        assert t["cutoff"] <= AS_OF and t["trip_id"] not in due
        assert 0 <= t["unsorted"] <= t["promised"]
        assert t["capacity"] > 0
        left = conn.execute("select departed_at from kpi.truck where trip_id = %s", (t["trip_id"],)).fetchone()
        assert left["departed_at"] is None or left["departed_at"] > AS_OF


@pytest.mark.db
def test_the_trucks_at_the_doors_are_the_ones_the_list_calls_waiting(conn):
    doors = desk.at_doors(conn, AS_OF)
    waiting = [t for t in tools.inbound_trucks(conn, AS_OF, 2, 1000) if t["arrived_at"] and t["unload_start"] is None]
    assert doors["trucks"] == len(waiting)
    assert doors["parcels"] == sum(t["parcel_count"] for t in waiting)


@pytest.mark.db
def test_the_plan_on_the_page_is_the_one_the_assistant_suggests(conn):
    client = TestClient(api.app)
    before = len(api._waiting)
    shown = client.get("/api/plan", params={"as_of": "2026-12-13T20:40"}).json()
    assert len(api._waiting) == before  # nothing waits for the lead because the page looked
    asked = client.post("/api/moves", json={"as_of": "2026-12-13T20:40"}).json()
    for key in ("moves", "missed_before", "missed_after", "until"):
        assert shown[key] == asked[key]


@pytest.mark.db
def test_the_causes_of_one_truck(conn):
    client = TestClient(api.app)
    trip = next(t for t in api._lookup(AS_OF, 3, 1000) if t.get("causes"))
    url = f"/api/trucks/{trip['trip_id']}/causes"
    body = client.get(url, params={"as_of": "2026-12-13T20:40", "lang": "en"}).json()
    assert len(body["causes"]) == len(trip["causes"])
    assert client.get("/api/trucks/99999999/causes", params={"as_of": "2026-12-13T20:40"}).status_code == 404


def test_the_page_tools_refuse_a_time_without_zone():
    naive = datetime(2026, 12, 13, 20, 40)
    for read in (desk.loading_trucks, desk.at_doors):
        with pytest.raises(ValueError):
            read(None, naive)


@pytest.mark.parametrize("hhmm", ["09:00", "14:58", "15:02", "20:40", "23:00"])
def test_what_waits_to_be_sorted_is_one_number_wherever_it_is_said(conn, hhmm):
    at = datetime.fromisoformat(f"2026-12-13T{hhmm}").replace(tzinfo=BANGKOK)
    d = TestClient(api.app).get("/api/overview", params={"as_of": at.isoformat()}).json()
    waiting = d["board"]["flow"][-1]["waiting"]
    assert waiting == d["summary"]["backlog"] - d["summary"]["ready"] == tools.waiting(conn, at)["to_sort"]
    assert sum(d["summary"]["queues"].values()) <= waiting  # the rest is on the belt


def test_what_a_truck_leaves_behind_does_not_shrink_once_it_has_cut_off(conn):
    row = conn.execute(
        "select t.trip_id, t.cutoff from kpi.truck t join kpi.parcel_progress p on p.promised_trip_id = t.trip_id "
        "where p.first_sorted_at > t.cutoff and p.first_sorted_at < t.cutoff + interval '5 minutes' "
        "and p.arrived_at < t.cutoff and t.departed_at > t.cutoff + interval '6 minutes' "
        "and t.planned_departure > t.cutoff group by 1, 2 having count(*) > 3 order by t.cutoff limit 1"
    ).fetchone()
    if row is None:
        pytest.skip("no truck in this load is still being sorted for at its cut-off")
    left = [
        next(
            t["unsorted"]
            for t in desk.loading_trucks(conn, row["cutoff"] + timedelta(minutes=m))
            if t["trip_id"] == row["trip_id"]
        )
        for m in (0, 6)
    ]
    assert left[0] == left[1] > 0
