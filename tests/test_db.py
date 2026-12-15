"""Checks against a loaded database. Skipped when PostgreSQL or the dbt models are not there.

make data-small && make kpi && make test
"""

from datetime import datetime, timedelta

import psycopg
import pytest
from sortdesk_app import db, outbox, tools
from sortdesk_app.agent import BANGKOK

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
