"""Trucks with more parcels than room: how it is worked out and how every screen says it."""

import os
from datetime import datetime, timedelta

import psycopg
import pytest
from fastapi.testclient import TestClient
from langgraph.checkpoint.memory import InMemorySaver
from psycopg.rows import dict_row
from sortdesk_app import api, db, line, summary, tools
from sortdesk_app.agent import BANGKOK, answer, build_graph, draft_message
from sortdesk_app.causes import truck_full
from sortdesk_app.floor import Floor, Shift
from sortdesk_app.planner import NOTHING_COMING, FullTruck

AS_OF = datetime(2026, 12, 2, 3, 0, tzinfo=BANGKOK)
CUTOFF = datetime(2026, 12, 2, 3, 35, tzinfo=BANGKOK)
PACE: tools.Pace = {
    "per_min": 100.0,
    "waiting": 500,
    "down": False,
    "floor": Floor(AS_OF, [], {}, [], [Shift(0, 1, 25, 100, 10)]),
}
FULL: tools.TripRisk = {
    "trip_id": 9,
    "hub_en": "Bangkok East",
    "hub_th": "กรุงเทพตะวันออก",
    "cutoff": CUTOFF,
    "promised": 3900,
    "not_arrived": 0,
    "waiting_sort": 0,
    "sorted": 3900,
    "capacity": 4000,
    "left_behind": 481,
    "on_time": "full",
    "sorted_by": None,
    "causes": [truck_full(4000, 481)],
}


@pytest.mark.parametrize(
    "waiting, left, down, miss, state",
    [
        (0, 481, False, None, "full"),
        (0, tools.FULL_LEAST - 1, False, None, "done"),  # a handful is within the estimate's error
        (50, 481, True, None, "full"),  # what is sorted already does not fit, whatever the sorter does
        (50, 481, False, 50, "full"),  # late as well, but hurrying would not get them on
        (50, 0, False, 50, "late"),
        (50, 0, True, None, "stopped"),
    ],
)
def test_a_truck_is_full_when_enough_parcels_will_not_fit(waiting, left, down, miss, state):
    trip: tools.TripRisk = {**FULL, "waiting_sort": waiting, "left_behind": left, "will_miss": miss}
    assert tools.on_time(trip, {**PACE, "down": down})[0] == state


def test_an_estimate_without_the_capacity_says_what_it_did_before():
    trip: tools.TripRisk = {**FULL}
    del trip["left_behind"], trip["capacity"]
    assert tools.on_time(trip, PACE)[0] == "done"


def test_the_fixed_answer_asks_for_a_truck_and_not_for_speed():
    th, en = answer("คันไหนเสี่ยง", AS_OF, [FULL]), answer("Which truck is at risk?", AS_OF, [FULL])
    assert "จุได้ 4,000 ชิ้น" in th["text"] and "481" in th["text"] and "ต้องเพิ่มรถ" in th["text"]
    assert "holds 4,000" in en["text"] and "481" in en["text"] and "an extra truck will" in en["text"]
    assert th["causes"] == en["causes"] == ["truck_full"]
    assert {"481", "4,000"} <= {n["value"] for n in en["numbers"]}  # each with where it comes from


def test_a_full_truck_behind_a_sorted_one_is_not_called_all_sorted():
    done: tools.TripRisk = {**FULL, "on_time": "done", "left_behind": 0, "causes": []}
    assert "ครบแล้ว" not in answer("?", AS_OF, [FULL, done])["text"]
    assert "ครบแล้ว" in answer("?", AS_OF, [done])["text"]


def test_the_draft_asks_for_an_extra_truck():
    draft = draft_message(AS_OF, [FULL])
    assert draft and "หารถเสริม" in draft and "481" in draft and "เร่ง" not in draft


def moves_text(full: list[FullTruck], lang: str) -> str:
    graph = build_graph(
        lambda *a: [],
        staffing=lambda as_of: {
            "queues": {"unload": 0, "induct": 0, "manual_sort": 0},
            "heads": {"unload": 4, "induct": 3, "manual_sort": 2},
            "confirmed": [],
            "seen": 0,
        },
        queue=lambda *a: 0,
        checkpointer=InMemorySaver(),
        outlook=lambda as_of: {**NOTHING_COMING, "full": full},
    )
    asked = {"kind": "moves", "as_of": AS_OF.isoformat(), "lang": lang}
    return graph.invoke(asked, {"configurable": {"thread_id": "t"}})["answer"]["text"]


def test_the_plan_says_what_moving_people_cannot_fix():
    # the second truck to a place starts with what the first left behind, so those are not counted twice
    full: list[FullTruck] = [
        {"hub_en": "Bangkok East", "left_behind": 481},
        {"hub_en": "Bangkok East", "left_behind": 500},
        {"hub_en": "Bangkok South", "left_behind": 100},
    ]
    assert "รถเต็ม 3 คัน" in moves_text(full, "th") and "600 ชิ้น" in moves_text(full, "th")
    assert "3 trucks are full" in moves_text(full, "en") and "600 sorted parcels" in moves_text(full, "en")
    assert "เต็ม" not in moves_text([], "th") and "full" not in moves_text([], "en")


def test_the_line_card_says_what_does_not_fit():
    card = line.alert_message([FULL], AS_OF, None)
    assert line.at_risk([FULL]) == [FULL]
    assert "กรุงเทพตะวันออก" in card["altText"] and "481" in str(card["contents"]["body"])


def test_the_shift_summary_names_the_full_trucks_that_left_most_behind():
    trucks: list[summary.FullTruck] = [
        {
            "trip_id": i,
            "destination": f"ปลายทาง{i}",
            "destination_en": f"Place {i}",
            "departed_at": CUTOFF,
            "capacity": 4000,
            "left_behind": 900 - i,
        }
        for i in range(summary.SHOWN_FULL + 2)
    ]
    th, en = summary._full_lines(trucks, "th"), summary._full_lines(trucks, "en")
    assert th[0] == "รถเต็ม 7 เที่ยว ของขึ้นไม่หมด" and th[-1] == "- และอีก 2 เที่ยว"
    assert "Place 0, left 03:35, holds 4,000: 900 sorted" in en[1] and en[-1] == "- and 2 more"
    assert summary._full_lines([], "th") == []


# ---- against a loaded database ----


@pytest.fixture(scope="module")
def conn():
    try:
        c = db.connect()
        c.execute("select capacity from kpi.truck limit 1")
    except psycopg.Error as exc:
        pytest.skip(f"no loaded database: {type(exc).__name__}")
    yield c
    c.close()


@pytest.fixture(scope="module")
def raw():
    try:
        c = psycopg.connect(os.environ.get("EVAL_DSN", ""), row_factory=dict_row)
        c.execute("select 1 from ops.scan_event limit 1")
    except psycopg.Error as exc:
        pytest.skip(f"no role that reads the raw scans: {type(exc).__name__}")
    yield c
    c.close()


@pytest.mark.parametrize("when", ["2026-12-02T03:00", "2026-12-13T18:30", "2026-12-13T20:10", "2026-12-13T22:15"])
def test_the_space_left_matches_a_count_parcel_by_parcel(conn, raw, when, monkeypatch):
    """The evals' answer key counts the sorted parcels in the raw scans, one by one."""
    from pathlib import Path

    monkeypatch.syspath_prepend(str(Path(__file__).parents[1] / "evals"))
    import run

    # the load CI uses is a third of the real size, so its trucks are made smaller to fill up
    small = "ceil({}capacity / 6.0)::int as capacity"
    monkeypatch.setattr(tools, "SAME_HUBS_SQL", tools.SAME_HUBS_SQL.replace(" capacity\n", f" {small.format('')}\n"))
    monkeypatch.setattr(run, "HUB_TRUCKS_TRUTH", run.HUB_TRUCKS_TRUTH.replace("r.capacity", small.format("r.")))
    as_of = datetime.fromisoformat(when).replace(tzinfo=BANGKOK)
    trips = [t["trip_id"] for t in tools.trips_at_risk(conn, as_of, hours=3, limit=1000)]
    pace = tools.sort_pace(conn, as_of, tools.shift_start(as_of))
    found = tools.truck_space(conn, as_of, trips, pace)
    assert set(found) == set(trips)
    assert any(t["left_behind"] >= tools.FULL_LEAST for t in found.values()), "no full truck to compare"
    assert found == run.left_behind(raw, as_of, trips, pace)


def test_a_database_without_the_capacity_still_answers(conn, monkeypatch, caplog):
    monkeypatch.setattr(tools, "SAME_HUBS_SQL", tools.SAME_HUBS_SQL.replace("capacity", "capacity_not_there"))
    trips = tools.trips_by_risk(conn, AS_OF, hours=3, limit=50)
    assert trips and all("capacity" not in t for t in trips)
    assert "deploy.md" in caplog.text


def test_the_page_gets_every_truck_of_the_next_hours(conn):
    at = datetime(2026, 12, 13, 20, 40, tzinfo=BANGKOK)
    body = TestClient(api.app).get("/api/overview", params={"as_of": "2026-12-13T20:40"}).json()
    due = conn.execute(
        "select count(*) as n from kpi.truck where cutoff > %s and cutoff <= %s", (at, at + timedelta(hours=3))
    ).fetchone()
    assert len(body["trips"]) == due["n"] > 8


def test_the_data_ends_where_the_parcels_do(conn):
    # trucks are planned a day further than the scans go: the page would open on an empty center
    first, end = tools.data_range(conn)
    last = conn.execute("select max(arrived_at) as at from kpi.parcel_progress").fetchone()["at"]
    assert first < end <= last


def test_the_summary_is_in_the_language_of_the_page(conn):
    client = TestClient(api.app)
    th, en = (client.get("/api/summary", params={"as_of": "2026-12-13T23:00", "lang": x}).json() for x in ("th", "en"))
    assert th["text"].startswith("สรุปกะ") and en["text"].startswith("Shift 15:00–23:00")
    assert not any("\u0e00" <= c <= "\u0e7f" for c in en["text"])
    assert [t["trip_id"] for t in th["late_trucks"]] == [t["trip_id"] for t in en["late_trucks"]]
    assert client.get("/api/summary", params={"as_of": "2026-12-13T23:00", "lang": "fr"}).status_code == 422
