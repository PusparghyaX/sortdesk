"""What confirmed orders should do to the trucks: the estimate the page lays over the recorded figures."""

from datetime import datetime, timedelta

import psycopg
import pytest
from sortdesk_app import db, orders, outcome, tools
from sortdesk_app.agent import BANGKOK

AT = datetime(2026, 12, 13, 20, 40, tzinfo=BANGKOK)
HEADS = {"unload": 10, "induct": 4, "manual_sort": 3, "loadout": 10}


def moved(people: int, at: datetime = AT, induct: int = 5000) -> outcome.Moved:
    moves = [{"from_role": "manual_sort", "to_role": "induct", "people": people}]
    queues = {"unload": 5000, "induct": induct}
    return {"moves": moves, "heads": HEADS, "queues": queues, "at": at}  # type: ignore[typeddict-item]


def order(kind: str, trip_id: int, at: datetime, minutes: int = 0) -> outcome.Ordered:
    return {"kind": kind, "trip_id": trip_id, "minutes": minutes, "at": at}


def test_people_moved_to_the_belt_make_the_line_faster_until_the_shift_ends():
    b = outcome.boost(moved(2))
    assert b["per_min"] > 0
    assert (b["at"], b["until"].astimezone(BANGKOK).hour) == (AT, 23)


@pytest.fixture(scope="module")
def late():
    """An hour of the last day in which a truck will leave parcels behind, and the trucks at that time."""
    try:
        conn = db.connect()
        _, last = tools.data_range(conn)
    except psycopg.Error as exc:
        pytest.skip(f"no loaded database: {type(exc).__name__}")
    with conn:
        for back in range(24):
            at = last - timedelta(hours=back)
            trips = tools.trips_by_risk(conn, at, hours=3, limit=1000)
            behind = [t for t in trips if (t.get("will_miss") or 0) >= 10]
            if behind:
                yield conn, at, max(behind, key=lambda t: t.get("will_miss") or 0), trips
                return
    pytest.fail("no truck leaves anything behind on the last day")


def missed(conn, at, orders=(), moves=()) -> dict[int, int]:
    return {t["trip_id"]: t["missed"] for t in outcome.estimate(conn, at, list(orders), list(moves))["trucks"]}


@pytest.mark.db
def test_nothing_ordered_changes_nothing(late):
    conn, at, truck, _ = late
    assert outcome.estimate(conn, at, [], []) == {"trucks": [], "boosts": []}
    later = order("extra", truck["trip_id"], at + timedelta(minutes=1))
    assert outcome.estimate(conn, at, [later], [])["trucks"] == []


@pytest.mark.db
def test_an_extra_truck_clears_its_own_and_leaves_the_others(late):
    conn, at, truck, trips = late
    after = missed(conn, at, [order("extra", truck["trip_id"], at)])
    assert after.pop(truck["trip_id"]) == 0
    for t in trips:
        if t["trip_id"] in after:
            assert after[t["trip_id"]] == (t.get("will_miss") or 0)


@pytest.mark.db
def test_sorting_a_truck_first_helps_it_at_the_cost_of_the_others(late):
    conn, at, truck, trips = late
    after = missed(conn, at, [order("rush", truck["trip_id"], at)])
    assert after[truck["trip_id"]] <= truck["will_miss"]
    assert all(after[t["trip_id"]] >= (t.get("will_miss") or 0) for t in trips if t["trip_id"] != truck["trip_id"])


@pytest.mark.db
def test_a_held_truck_has_a_later_cutoff_and_misses_less(late):
    conn, at, truck, _ = late
    out = outcome.estimate(conn, at, [order("hold", truck["trip_id"], at, 30)], [])
    held = next(t for t in out["trucks"] if t["trip_id"] == truck["trip_id"])
    assert held["cutoff"] == truck["cutoff"] + timedelta(minutes=30)
    assert held["missed"] < truck["will_miss"]


@pytest.mark.db
def test_people_moved_leave_no_truck_worse_off(late):
    conn, at, truck, trips = late
    after = missed(conn, at, moves=[moved(2, at)])
    assert after[truck["trip_id"]] < truck["will_miss"]
    assert all(after[t["trip_id"]] <= (t.get("will_miss") or 0) for t in trips)


@pytest.mark.db
def test_what_an_order_promises_is_what_the_desk_shows_after_it(late):
    conn, at, truck, _ = late
    trip = truck["trip_id"]
    given: list[outcome.Ordered] = []
    left = truck["will_miss"]
    for _ in range(3):
        offered = [c for c in orders.choices(conn, at, trip, given) if c["known"]]
        if not offered:
            break
        best = offered[0]
        assert best["before"] == left and best["after"] < left
        given.append(order(best["kind"], trip, at, best["minutes"]))
        left = missed(conn, at, given)[trip]
        assert best["after"] == left
    assert given and not {o["kind"] for o in given} & {c["kind"] for c in orders.choices(conn, at, trip, given)}
