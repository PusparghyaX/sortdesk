"""Why a truck is late: the rules on made-up rows, then on a loaded database."""

from datetime import datetime, timedelta

import psycopg
import pytest
from sortdesk_app import causes, db, tools
from sortdesk_app.agent import BANGKOK

AT = datetime(2026, 12, 13, 20, 40, tzinfo=BANGKOK)


def ago(minutes):
    return AT - timedelta(minutes=minutes)


def held(first_in=180, inbound=1, on_the_way=0, rework=0, unload=0, induct=0):
    return {
        "inbound_trip_id": inbound,
        "first_in": ago(first_in),
        "on_the_way": on_the_way,
        "rework": rework,
        "unload": unload,
        "induct": induct,
    }


def floor(stops=(), staff=(), volume=(), late=None, moved=None):
    lists = {"stops": list(stops), "staff": list(staff), "volume": list(volume)}
    return {**lists, "late": late or {}, "moved": moved or {}}


def found(rows, on):
    return causes._truck_causes(rows, on, AT)


def test_parcels_waiting_their_turn_have_no_cause():
    assert found([held(induct=400)], floor()) == []


def test_a_stop_counts_only_while_the_trucks_parcels_were_here():
    stop = {"state": "down", "start": ago(45), "end": ago(10)}
    [cause] = found([held(induct=400)], floor(stops=[stop]))
    assert cause["code"] == "sorter_down" and cause["parcels"] == 400
    assert cause["facts"] == {"from": "19:55", "to": "20:30", "minutes": 35}
    assert found([held(first_in=5, induct=400)], floor(stops=[stop])) == []


def test_a_stop_that_goes_on_has_no_end():
    [cause] = found([held(induct=400)], floor(stops=[{"state": "down", "start": ago(45), "end": None}]))
    assert cause["facts"] == {"from": "19:55", "to": None, "minutes": 45}


def test_missing_people_are_named_at_the_stage_the_parcels_wait_for():
    shift = {"until_ts": ago(-140), "planned": 6}
    absent = [{**shift, "role": "induct", "present": 3}, {**shift, "role": "unload", "present": 6}]
    [cause] = found([held(unload=100, induct=300)], floor(staff=absent))
    assert cause["facts"] == {"role": "induct", "present": 3, "planned": 6} and cause["parcels"] == 400
    assert found([held(induct=300)], floor(staff=[{**absent[0], "present": 5}])) == []


def test_people_moved_in_since_are_told_with_the_missing_ones():
    short = {"role": "induct", "until_ts": ago(-140), "present": 3, "planned": 6}
    [cause] = found([held(induct=300)], floor(staff=[short], moved={"induct": 2, "manual_sort": -2}))
    assert cause["code"] == "short_staffed" and cause["facts"]["moved"] == 2
    assert causes.words(cause, "en") == "3 of the 6 people planned for induct came in (2 moved in since)"
    assert causes.words(cause, "th") == "คนป้อนสายพานมา 3 จาก 6 คนตามแผน (ย้ายมาเพิ่มแล้ว 2 คน)"
    # a shift that is over had its own people: this shift's moves are not told about it
    before = {**short, "until_ts": ago(20)}
    [cause] = found([held(induct=300)], floor(staff=[before], moved={"induct": 2}))
    assert "moved" not in cause["facts"] and causes.words(cause, "th") == "คนป้อนสายพานมา 3 จาก 6 คนตามแผน"


def test_more_parcels_than_the_plan():
    hours = [{"hour": ago(60 * h + 40), "forecast": 1000, "received": 1500} for h in range(5, -1, -1)]
    [cause] = found([held(induct=300)], floor(volume=hours))
    assert cause["code"] == "over_plan" and cause["facts"]["received"] == 9000 and cause["facts"]["forecast"] == 6000
    assert found([held(induct=300)], floor(volume=[{**h, "received": 1200} for h in hours])) == []


def test_a_late_inbound_truck_takes_the_blame_for_its_own_parcels_only():
    late = {
        7: {"planned_arrival": ago(200), "arrived_at": ago(100)},
        8: {"planned_arrival": ago(90), "arrived_at": None},
    }
    rows = [held(inbound=7, unload=50), held(inbound=8, on_the_way=60), held(inbound=1, induct=500)]
    [cause] = found(rows, floor(late=late))
    assert cause["code"] == "late_inbound" and cause["parcels"] == 110
    assert cause["facts"] == {"trucks": 2, "minutes": 100}


def test_the_cause_that_holds_up_the_most_comes_first_and_small_ones_are_left_out():
    stop = {"state": "down", "start": ago(45), "end": ago(10)}
    late = {7: {"planned_arrival": ago(200), "arrived_at": ago(100)}}
    rows = [held(inbound=7, unload=50), held(induct=400), held(rework=3)]
    assert [c["code"] for c in found(rows, floor(stops=[stop], late=late))] == ["sorter_down", "late_inbound"]


@pytest.fixture(scope="module")
def conn():
    try:
        c = db.connect()
        c.execute("select 1 from kpi.parcel_progress limit 1")
    except psycopg.Error as exc:
        pytest.skip(f"no database with the KPI models: {type(exc).__name__}")
    yield c
    c.close()


@pytest.mark.db
def test_the_stop_on_13_december_is_found_and_nothing_later_is_read(conn):
    trips = [t for t in tools.trips_by_risk(conn, AT, hours=3, limit=60) if t["waiting_sort"] >= 20]
    if not trips:
        pytest.skip("nothing waits at 20:40 in this load")
    ids = [t["trip_id"] for t in trips]
    during, after = causes.causes_for(conn, AT - timedelta(minutes=25), ids), causes.causes_for(conn, AT, ids)
    stops = [c for got in during.values() for c in got if c["code"] == "sorter_down"]
    assert stops and all(c["facts"]["to"] is None for c in stops)  # at 20:15 nobody knows when it ends
    assert any(c["facts"].get("to") == "20:30" for got in after.values() for c in got)


@pytest.mark.db
def test_the_time_needs_a_zone_and_no_truck_is_no_question(conn):
    with pytest.raises(ValueError):
        causes.causes_for(conn, datetime(2026, 12, 13, 20, 40), [1])
    assert causes.causes_for(conn, AT, []) == {}
