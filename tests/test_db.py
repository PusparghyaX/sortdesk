"""Checks against a loaded database. Skipped when PostgreSQL or the dbt models are not there.

make data-small && make kpi && make test
"""

import os
from datetime import datetime, timedelta

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row
from sortdesk_app import api, db, outbox, tools
from sortdesk_app.agent import BANGKOK
from sortdesk_app.planner import NOTHING_COMING, after_moves

pytestmark = pytest.mark.db


@pytest.fixture(scope="module")
def conn():
    try:
        c = db.connect()
        with c.cursor() as cur:
            cur.execute("select 1 from kpi.parcel_progress limit 1")
    except psycopg.Error as exc:
        pytest.skip(f"no loaded database: {type(exc).__name__}")
    yield c
    c.close()


def test_counts_add_up(conn):
    first, last = tools.data_range(conn)
    as_of = first + (last - first) / 2
    trips = tools.trips_at_risk(conn, as_of, hours=6, limit=50)
    assert trips
    for t in trips:
        assert t["not_arrived"] + t["waiting_sort"] + t["sorted"] == t["promised"]
        assert as_of < t["cutoff"] <= as_of + timedelta(hours=6)


def test_worst_truck_comes_first(conn):
    first, last = tools.data_range(conn)
    trips = tools.trips_at_risk(conn, first + (last - first) / 2, hours=6, limit=50)
    waiting = [t["waiting_sort"] for t in trips]
    assert waiting == sorted(waiting, reverse=True)


def test_inbound_trucks_never_show_a_time_after_as_of(conn):
    first, last = tools.data_range(conn)
    as_of = (first + (last - first) / 2).replace(hour=20, minute=40, second=0, microsecond=0)
    trucks = tools.inbound_trucks(conn, as_of)
    assert trucks
    for t in trucks:
        assert t["arrived_at"] is None or t["arrived_at"] <= as_of
        assert t["unload_start"] is None or (t["arrived_at"] is not None and t["unload_start"] <= as_of)
        # a truck still listed after arriving has parcels left on it; one not here has none off it
        assert t["unloaded"] < t["parcel_count"] if t["arrived_at"] else t["unloaded"] == 0
        assert t["arrived_at"] is not None or t["planned_arrival"] <= as_of + timedelta(hours=2)
    # those at a dock come first, in the order they arrived
    here = [t["arrived_at"] for t in trucks if t["arrived_at"]]
    assert here == sorted(here) and trucks[: len(here)] == [t for t in trucks if t["arrived_at"]]


def test_a_truck_is_never_further_back_in_the_sort_line_than_the_whole_line(conn):
    first, last = tools.data_range(conn)
    as_of = (first + (last - first) / 2).replace(hour=20, minute=40, second=0, microsecond=0)
    trips = tools.trips_at_risk(conn, as_of, hours=3, limit=8)
    ahead = tools.queue_ahead(conn, as_of, [t["trip_id"] for t in trips])
    waiting = tools.shift_board(conn, as_of, as_of - timedelta(hours=1), as_of)["flow"][-1]["waiting"]
    for t in trips:
        if t["waiting_sort"]:
            assert t["waiting_sort"] <= ahead[t["trip_id"]] <= waiting
        else:
            assert t["trip_id"] not in ahead
    assert tools.queue_ahead(conn, as_of, []) == {}


def test_queues_and_heads_on_an_evening(conn):
    as_of = datetime(2026, 12, 1, 20, 40, tzinfo=BANGKOK)  # inside every load, CI's 7 days too
    queues = tools.queues(conn, as_of)
    assert set(queues) == {"unload", "induct", "manual_sort"}
    assert set(tools.heads(conn, as_of)) == {"unload", "induct", "manual_sort", "load"}


def test_a_parcel_still_on_the_truck_is_in_the_unload_queue(conn):
    # how long queues are depends on the load, so pick a moment from the data itself
    row = conn.execute(
        "select arrived_at + (unloaded_at - arrived_at) / 2 as t from kpi.parcel_progress "
        "where unloaded_at > arrived_at limit 1"
    ).fetchone()
    assert tools.queues(conn, row["t"])["unload"] > 0


def test_a_known_missort_waits_until_it_is_sorted_again(conn):
    row = conn.execute(
        "select exception_at + (sorted_at - exception_at) / 2 as t from kpi.parcel_progress "
        "where first_sorted_at < exception_at and sorted_at > exception_at limit 1"
    ).fetchone()
    waiting = tools.queues(conn, row["t"])["manual_sort"]
    assert waiting > 0


@pytest.mark.parametrize("table", ["truth.incident", "ops.scan_event", "ref.dest_hub", "app.outbox"])
def test_agent_role_reads_only_the_kpi_schema(conn, table):
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        conn.execute(f"select 1 from {table} limit 1")
    conn.rollback()


@pytest.mark.parametrize("column", ["promised_trip_id", "arrived_at", "unloaded_at", "inducted_at", "departed_at"])
def test_parcel_lookups_use_an_index(conn, column):
    # without one, every lookup reads the whole table, and on a cold cache that runs past
    # the agent's 5-second limit
    row = conn.execute(
        """
        select count(*) as n
        from pg_index i
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
        where i.indrelid = 'kpi.parcel_progress'::regclass and a.attname = %s
        """,
        (column,),
    ).fetchone()
    assert row["n"] >= 1


def test_agent_role_has_a_five_second_timeout(conn):
    assert conn.execute("show statement_timeout").fetchone()["statement_timeout"] == "5s"
    conn.rollback()


@pytest.mark.parametrize(
    "statement",
    [
        "create table kpi.should_not_exist (a int)",
        "create temporary table should_not_exist (a int)",
        "delete from kpi.truck",
        "insert into app.outbox (thread_id, channel, message) values ('x', 'line', 'x')",
        "update app.outbox set sent_at = now()",
        "truncate kpi.truck",
        "drop table kpi.truck",
        "alter role agent_ro superuser",
        "copy (select 1) to program 'true'",
    ],
)
def test_agent_role_cannot_write_even_outside_read_only_mode(conn, statement):
    conn.rollback()
    conn.execute("set transaction read write")  # the role could ask for this; privileges must still stop it
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        conn.execute(statement)
    conn.rollback()


def test_outbox_role_can_only_use_the_outbox(conn):
    with outbox._connect() as writer:
        writer.execute("insert into app.outbox (thread_id, channel, message) values ('test-rollback', 'line', 'x')")
        writer.rollback()
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            writer.execute("select 1 from kpi.truck limit 1")
        writer.rollback()
        with pytest.raises(psycopg.errors.InsufficientPrivilege):  # it marks a message as sent, never rewords one
            writer.execute("update app.outbox set message = 'y'")
        writer.rollback()


@pytest.fixture
def clean_up_moves(conn):
    """Removes what the test confirms: the app's roles cannot delete, so this uses the loader's."""
    dsn = os.environ.get("SORTDESK_DSN", "postgresql://postgres:postgres@localhost:5432/sortdesk")

    def delete():
        with psycopg.connect(dsn) as admin:
            admin.execute("delete from app.outbox where moves_until >= '2031-01-01'")

    delete()
    yield
    delete()


def test_a_move_is_confirmed_once_and_then_counts_for_the_rest_of_the_shift(clean_up_moves, monkeypatch):
    # a date no load reaches, so a lead's own confirmations are not in the way
    heads = {"unload": 4, "induct": 3, "manual_sort": 2}
    monkeypatch.setattr(api.tools, "queues", lambda c, at: {"unload": 0, "induct": 7000, "manual_sort": 0})
    monkeypatch.setattr(api.tools, "heads", lambda c, at: heads)
    due = {"waiting": 3500, "ahead": 7000}  # a truck an hour away, which three people at the belt cannot make
    monkeypatch.setattr(
        api.tools,
        "outlook",
        lambda c, at: {**NOTHING_COMING, "trucks": [{**due, "cutoff": at + timedelta(hours=1)}]},
    )
    client = TestClient(api.app)

    def suggest(at):
        return client.post("/api/moves", json={"as_of": at}).json()

    def confirm(suggestion):
        return client.post(f"/api/approvals/{suggestion['thread_id']}", json={"approve": True})

    first, second = suggest("2031-01-05T20:40"), suggest("2031-01-05T20:40")
    assert confirm(first).status_code == 200
    assert confirm(second).status_code == 409
    after = suggest("2031-01-05T22:59")
    assert after["heads"] == after_moves(heads, first["moves"]) != heads
    # the page's floor shows the same people as the assistant counts
    overview = client.get("/api/overview", params={"as_of": "2031-01-05T22:59"}).json()
    assert overview["heads"] == after["heads"]
    assert suggest("2031-01-05T23:00")["heads"] == heads
    # before the confirmation nothing of it is known, but it can no longer be contradicted
    earlier = suggest("2031-01-05T20:00")
    assert earlier["heads"] == heads
    assert confirm(earlier).status_code == 409


def board_pace(board: tools.Board) -> tuple[float, bool]:
    """The truck list's pace (web/src/lib/pace.ts sortPace), worked out the same way from the board."""
    flow = board["flow"]
    t0 = flow[0]["at"]
    end = round((flow[-1]["at"] - t0).total_seconds())
    stops = [
        ((o["start"] - t0).total_seconds(), (o["end"] - t0).total_seconds())
        for o in board["outages"]
        if o["state"] == "down"
    ]
    per_sec: dict[int, int] = {}
    for sec, n in board["ticks"]["sort"]:
        per_sec[sec] = per_sec.get(sec, 0) + n
    run = sorted_ = 0
    for sec in range(end, 0, -1):
        if run >= 15 * 60:
            break
        if any(a < sec <= b for a, b in stops):
            continue
        run += 1
        sorted_ += per_sec.get(sec, 0)
    down = any(o["ongoing"] and o["state"] == "down" for o in board["outages"])
    return (sorted_ * 60 / run if run else 0.0), down


@pytest.mark.parametrize("hhmm", ["15:05", "16:20", "20:10", "20:40", "21:00"])
def test_the_agent_reads_the_same_sort_pace_as_the_truck_list(conn, hhmm):
    # in the load CI uses, 13 Dec has a sorter stop from 19:55 to 20:30 and a short one at 16:09
    as_of = datetime.fromisoformat(f"2026-12-13T{hhmm}").replace(tzinfo=BANGKOK)
    start = tools.shift_start(as_of)
    board = tools.shift_board(conn, as_of, start, start + timedelta(hours=8))
    pace = tools.sort_pace(conn, as_of, start)
    per_min, down = board_pace(board)
    assert pace["down"] == down
    assert pace["per_min"] == pytest.approx(per_min, rel=0.02, abs=0.5)


def test_the_sorter_stopped_means_no_estimate(conn):
    as_of = datetime(2026, 12, 13, 20, 10, tzinfo=BANGKOK)
    trips = tools.trips_by_risk(conn, as_of, hours=3, limit=50)
    assert trips and all(t["on_time"] in ("stopped", "done", "short") for t in trips)
    assert all(t["sorted_by"] is None for t in trips)


def test_trucks_that_will_miss_their_cut_off_come_first(conn):
    as_of = datetime(2026, 12, 13, 21, 0, tzinfo=BANGKOK)
    trips = tools.trips_by_risk(conn, as_of, hours=3, limit=50)
    order = [tools.RISK_ORDER[t["on_time"]] for t in trips]
    assert order == sorted(order)
    late = [t for t in trips if t["on_time"] == "late"]
    assert late, "the evening of 13 Dec has trucks behind in the load CI uses"
    for t in late:
        assert t["sorted_by"] is not None and t["sorted_by"] > t["cutoff"]
    # within the late ones, the earliest cut-off first: the one the truck list shows at the top
    assert [t["cutoff"] for t in late] == sorted(t["cutoff"] for t in late)
    # the same trucks and counts as before, only ordered by the estimate
    plain = tools.trips_at_risk(conn, as_of, hours=3, limit=50)
    assert sorted(t["trip_id"] for t in trips) == sorted(t["trip_id"] for t in plain)


@pytest.mark.parametrize("hhmm", ["18:00", "20:10", "20:40", "21:00", "23:30"])
def test_the_evals_answer_key_ranks_the_trucks_as_the_agent_does(conn, hhmm, monkeypatch):
    # the eval recomputes the estimate from the raw scans; both must put the same truck first
    import importlib.util
    from pathlib import Path

    monkeypatch.syspath_prepend(str(Path(__file__).parents[1] / "evals"))  # it imports evals/causes.py
    spec = importlib.util.spec_from_file_location("eval_run", Path(__file__).parents[1] / "evals" / "run.py")
    assert spec and spec.loader
    run = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(run)
    as_of = datetime.fromisoformat(f"2026-12-13T{hhmm}").replace(tzinfo=BANGKOK)
    try:  # the raw scans are closed to the agent's role: EVAL_DSN, or the PG* variables CI sets
        with psycopg.connect(os.environ.get("EVAL_DSN", ""), row_factory=dict_row) as raw:
            truth = run.truth_for(raw, as_of)["risk"]
    except psycopg.Error as exc:
        pytest.skip(f"no role that reads the raw scans: {type(exc).__name__}")
    agent = tools.trips_by_risk(conn, as_of, hours=3, limit=50)
    assert [(t["trip_id"], t["on_time"]) for t in truth] == [(t["trip_id"], t["on_time"]) for t in agent]


def test_the_simulated_hub_is_not_taken_for_a_hubs_own_records(conn):
    assert tools.own_data(conn) is False
