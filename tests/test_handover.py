"""The handover page's figures: one shift beside the same shift a day earlier, truck by truck."""

from datetime import timedelta

import psycopg
import pytest
from fastapi.testclient import TestClient
from sortdesk_app import api, db, handover, summary, tools


@pytest.fixture(scope="module")
def last():
    """The end of the last whole shift in the data, and a connection."""
    try:
        conn = db.connect()
        _, until = tools.data_range(conn)
    except psycopg.Error as exc:
        pytest.skip(f"no loaded database: {type(exc).__name__}")
    with conn:
        yield conn, summary.shift_period(until)[0]


@pytest.mark.db
def test_the_figures_are_the_sum_of_the_trucks(last):
    conn, end = last
    h = handover.read(conn, end)
    assert h["over"] and h["trucks"]
    f = h["figures"]
    assert f["missed"] == sum(t["missed"] for t in h["trucks"])
    assert f["left_behind"] == sum(t["left_behind"] for t in h["trucks"])
    assert f["on_time"] == f["trucks"] - sum(t["late_minutes"] > 0 for t in h["trucks"])
    assert (f["received"], f["dispatched"]) == (h["summary"]["received"], h["summary"]["dispatched"])


@pytest.mark.db
def test_every_late_and_full_truck_of_the_summary_is_among_the_trucks(last):
    conn, end = last
    for back in range(6):
        h = handover.read(conn, end - timedelta(hours=8 * back))
        trucks = {t["trip_id"]: t for t in h["trucks"]}
        for late in h["summary"]["late_trucks"]:
            if late["departed_at"] is None:  # told as still here
                assert late["trip_id"] not in trucks
                continue
            assert trucks[late["trip_id"]]["late_minutes"] == late["late_minutes"]
        for full in h["summary"]["full_trucks"]:
            assert trucks[full["trip_id"]]["left_behind"] == full["left_behind"]
        assert all(0 <= t["missed"] <= t["promised"] for t in h["trucks"])


@pytest.mark.db
def test_a_truck_belongs_to_one_shift_and_each_shift_starts_with_what_the_last_one_left(last):
    conn, end = last
    seen: set[int] = set()
    left = None
    for back in range(8, -1, -1):
        h = handover.read(conn, end - timedelta(hours=8 * back))
        trucks = {t["trip_id"] for t in h["trucks"]}
        assert not trucks & seen
        seen |= trucks
        f = h["figures"]
        # a parcel without a departure drops out of the backlog after 48 hours
        assert left is None or abs(f["backlog"] - f["received"] + f["dispatched"] - left) <= 20
        left = f["backlog"]


@pytest.mark.db
def test_what_missed_the_trucks_is_what_did_not_go_with_them(last):
    conn, end = last
    for back in range(8):
        at = end - timedelta(hours=8 * back)
        h = handover.read(conn, at)
        ids = [t["trip_id"] for t in h["trucks"]]
        stayed = conn.execute(
            """select count(*) as n from kpi.parcel_progress pp join kpi.truck t on t.trip_id = pp.promised_trip_id
            where t.trip_id = any(%s) and pp.departed_trip_id is distinct from t.trip_id
              and (pp.departed_at is null or pp.departed_at > t.departed_at)""",
            (ids,),
        ).fetchone()["n"]
        told = h["figures"]["missed"] + h["figures"]["left_behind"]
        # fewer than FULL_LEAST left by one truck are not told of
        assert told <= stayed <= told + tools.FULL_LEAST * len(ids) / 2


@pytest.mark.db
def test_a_shift_is_set_beside_the_same_one_a_day_earlier(last):
    conn, end = last
    assert handover.read(conn, end)["day_before"] == handover.read(conn, end - timedelta(days=1))["figures"]
    first, _ = tools.data_range(conn)
    assert handover.read(conn, first + timedelta(hours=4))["day_before"] is None


@pytest.mark.db
def test_nothing_after_the_moment_is_told(last):
    conn, end = last
    at = end - timedelta(hours=2)
    h = handover.read(conn, at)
    assert not h["over"]
    assert all(h["summary"]["shift_start"] < t["departed_at"] <= at for t in h["trucks"])
    assert all(t["cutoff"] <= at for t in h["loading"])
    assert all(t["cutoff"] <= at for t in h["trucks"])
    assert all(t["cutoff"] > at for t in h["next_trucks"])


@pytest.mark.db
def test_the_page_gets_it_in_its_language(last):
    _, end = last
    got = TestClient(api.app).get("/api/handover", params={"as_of": end.isoformat(), "lang": "en"})
    assert got.status_code == 200
    assert got.json()["summary"]["text"].startswith("Shift ")


@pytest.mark.db
def test_a_truck_that_never_left_is_told_once_with_all_its_parcels(last):
    conn, end = last
    never = conn.execute(
        "select trip_id from kpi.truck "
        "where departed_at is null and planned_departure <= %s and planned_departure > %s",
        (end - timedelta(hours=1), end - timedelta(hours=8 * 9)),
    ).fetchall()
    told = [t for back in range(9) for t in handover.read(conn, end - timedelta(hours=8 * back))["not_left"]]
    assert sorted(t["trip_id"] for t in told if t["trip_id"] in {n["trip_id"] for n in never}) == sorted(
        n["trip_id"] for n in never
    )
    for back in range(9):
        h = handover.read(conn, end - timedelta(hours=8 * back))
        assert h["figures"]["not_left"] == sum(t["missed"] for t in h["not_left"])
        assert not {t["trip_id"] for t in h["not_left"]} & {t["trip_id"] for t in h["trucks"] + h["loading"]}
