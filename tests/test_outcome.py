"""What confirmed orders should do to the trucks: the estimate the page lays over the recorded figures."""

from datetime import datetime, timedelta

import psycopg
import pytest
from sortdesk_app import db, orders, outcome, planner, tools
from sortdesk_app.agent import BANGKOK

AT = datetime(2026, 12, 13, 20, 40, tzinfo=BANGKOK)
HEADS = {"unload": 10, "induct": 4, "manual_sort": 3, "loadout": 10}


def moved(people: int, at: datetime = AT, induct: int = 5000) -> outcome.Moved:
    moves = [{"from_role": "manual_sort", "to_role": "induct", "people": people}]
    queues = {"unload": 5000, "induct": induct}
    return {"moves": moves, "heads": HEADS, "queues": queues, "at": at}  # type: ignore[typeddict-item]


def order(kind: str, trip_id: int, at: datetime, minutes: int = 0) -> outcome.Ordered:
    return {"kind": kind, "trip_id": trip_id, "minutes": minutes, "at": at}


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
def test_a_move_nobody_would_advise_is_not_made_to_look_good(late):
    """Two of three leave manual sort: its large parcels wait longer, and the page says so as the planner does."""
    conn, at, _, trips = late
    after = missed(conn, at, moves=[moved(2, at)])
    look, heads = tools.outlook(conn, at)["look"], tools.heads(conn, at)
    there = planner._floor(look, planner.after_moves({r: heads.get(r, 0) for r in planner.ROLES}, moved(2)["moves"]))
    assert {t: after[t] for t, _ in look["cutoffs"] if t in after} == {
        t: there.missed(t, cutoff) for t, cutoff in look["cutoffs"] if t in after
    }
    assert any(after[t["trip_id"]] != (t.get("will_miss") or 0) for t in trips if t["trip_id"] in after)


@pytest.mark.db
def test_a_plan_is_worth_the_same_to_the_page_as_to_line(late):
    """LINE and /api/plan say what advise() found; the page works the same moves out here."""
    conn, last, _, _ = late
    seen = 0
    for back in range(24):
        at = last - timedelta(hours=back)
        ahead = tools.outlook(conn, at)
        queues, heads = tools.queues(conn, at), tools.heads(conn, at)
        best = planner.advise(queues, heads, at, ahead)
        if not best["moves"]:
            continue
        seen += 1
        out = outcome.estimate(conn, at, [], [{"moves": best["moves"], "heads": heads, "queues": queues, "at": at}])
        due = {trip for trip, _ in ahead["look"]["cutoffs"]}
        left = [t["missed"] for t in out["trucks"] if t["trip_id"] in due and (t["missed"] or 0) >= planner.FEW]
        assert sum(left) == best["missed_after"] <= best["missed_before"], at
    assert seen


@pytest.mark.db
def test_people_moved_go_on_helping_until_the_shift_ends(late):
    conn, at, _, _ = late
    out = outcome.estimate(conn, at + timedelta(minutes=10), [], [moved(2, at)])
    assert all(b["at"] == at and b["until"] > at and b["per_min"] > 0 for b in out["boosts"])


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
