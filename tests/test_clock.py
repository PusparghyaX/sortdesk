"""The one clock: recorded days played at the real time, and what is refused while it runs."""

import json
import re
from datetime import datetime, timedelta
from threading import Barrier, Thread

import psycopg
import pytest
from fastapi.testclient import TestClient
from sortdesk_app import api, clock, db, tools
from sortdesk_app.clock import BANGKOK

LOOP = "2026-12-01T07:00/2026-12-08T07:00"  # inside the days every test load has


def at(text: str) -> datetime:
    return datetime.fromisoformat(text).replace(tzinfo=BANGKOK)


@pytest.fixture
def playing(monkeypatch):
    """The recorded week played at real time, with the real time set by the test."""
    monkeypatch.setenv("SORTDESK_CLOCK", LOOP)
    real = {"now": at("2027-03-10T18:31:07")}
    monkeypatch.setattr(clock, "now", lambda: real["now"])
    return real


@pytest.fixture
def conn():
    try:
        c = db.connect()
    except psycopg.OperationalError as exc:
        pytest.skip(f"no database: {exc}")
    with c:
        yield c


def test_without_a_setting_the_clock_stands_at_the_recorded_scene(monkeypatch):
    monkeypatch.delenv("SORTDESK_CLOCK", raising=False)
    assert not clock.live() and clock.now() == at("2026-12-13T20:40")
    # any moment may be asked for, as the evals do, and nothing is moved
    asked = at("2026-12-20T09:15:30")
    assert clock.moment(asked) == asked and clock.shift(asked) == timedelta(0)
    assert not clock.too_old_to_decide(at("2026-11-30T08:00"))


def test_a_real_clock_moves_nothing(monkeypatch):
    monkeypatch.setenv("SORTDESK_CLOCK", "real")
    assert clock.live() and clock.shift(datetime.now(BANGKOK)) == timedelta(0)


@pytest.mark.parametrize(
    "when", ["2027-03-10T18:31", "2026-12-23T00:00", "2026-12-08T07:00", "2028-02-29T06:59", "2020-01-01T12:00"]
)
def test_a_recorded_moment_is_the_same_weekday_and_time_of_day(playing, when):
    real = at(when)
    recorded = real - clock.shift(real)
    assert at("2026-12-01T07:00") < recorded <= at("2026-12-08T07:00")
    assert (recorded.weekday(), recorded.time()) == (real.weekday(), real.time())


def test_the_recorded_days_follow_each_other_without_a_gap(playing):
    end = at("2027-03-09T07:00")
    assert end.weekday() == at("2026-12-08T07:00").weekday()
    before = end - timedelta(minutes=1)
    assert before - clock.shift(before) == at("2026-12-08T06:59")
    # the shift that ends as the days start again is read as it was, and the next minute is the first of the new round
    assert end - clock.shift(end) == at("2026-12-08T07:00")
    after = end + timedelta(minutes=1)
    assert after - clock.shift(after) == at("2026-12-01T07:01")


@pytest.mark.parametrize(
    "value", ["2026-12-01T07:00/2026-12-05T07:00", "2026-12-08T07:00/2026-12-01T07:00", "tomorrow"]
)
def test_a_stretch_that_would_change_weekdays_is_refused(monkeypatch, value):
    monkeypatch.setenv("SORTDESK_CLOCK", value)
    with pytest.raises(ValueError):
        clock.live()


def test_nothing_after_now_is_answered(playing):
    assert clock.moment(at("2027-03-10T23:00")) == at("2027-03-10T18:31")
    assert clock.moment(datetime(2027, 3, 10, 9, 5, 59)) == at("2027-03-10T09:05")  # no offset: Bangkok time


def test_a_plan_for_a_moment_gone_by_cannot_be_confirmed(playing):
    assert not clock.too_old_to_decide(at("2027-03-10T18:20"))
    effect = {"moves": [], "since": "2027-03-10T15:00:00+07:00", "until": "2027-03-10T23:00:00+07:00", "seen": 0}
    with pytest.raises(api.TooOld):
        api._queue("t", "x", effect)


def test_the_floor_reads_the_same_under_real_dates(conn, playing):
    real = at("2027-03-10T20:40")
    playing["now"] = real
    recorded = real - clock.shift(real)
    by = real - recorded
    there = tools.trips_by_risk(conn, recorded, 3, 1000)
    with db.connect(real) as moved:
        here = tools.trips_by_risk(moved, real, 3, 1000)
        assert tools.queues(moved, real) == tools.queues(conn, recorded)
        assert tools.heads(moved, real) == tools.heads(conn, recorded)
        inbound = tools.inbound_trucks(moved, real)
    assert there and inbound and [t["trip_id"] for t in here] == [t["trip_id"] for t in there]
    assert [t["cutoff"] for t in here] == [t["cutoff"] + by for t in there]
    assert all(t["cutoff"].date() in (real.date(), real.date() + timedelta(days=1)) for t in here)
    assert [t["waiting_sort"] for t in here] == [t["waiting_sort"] for t in there]


def test_every_date_of_the_overview_is_real(conn, playing):
    got = api.overview(at("2027-03-10T18:31")).model_dump(mode="json")
    assert got["clock"]["live"] and got["clock"]["now"].startswith("2027-03-10T18:31:07")
    assert got["clock"]["first"].startswith("2027-03-03")

    def texts(value):
        if isinstance(value, dict):
            return [t for v in value.values() for t in texts(v)]
        if isinstance(value, list):
            return [t for v in value for t in texts(v)]
        return [value] if isinstance(value, str) else []

    dates = [t for t in texts(got) if t[:2] == "20" and t[4:5] == "-"]
    assert len(dates) > 20 and all(t.startswith("2027-03-") for t in dates)


def test_everyone_looking_at_a_minute_shares_one_read():
    overviews, reads, together = api._Overviews(), [], Barrier(4)

    def read(when):
        reads.append(when)
        return {"n": len(reads)}

    def look():
        together.wait()
        overviews.get(at("2027-03-10T18:31"), read)

    threads = [Thread(target=look) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(reads) == 1
    overviews.clear()  # a move was confirmed
    assert overviews.get(at("2027-03-10T18:31"), read) == {"n": 2}


def test_a_failed_read_is_not_kept():
    overviews = api._Overviews()

    def fail(when):
        raise psycopg.OperationalError("asleep")

    with pytest.raises(psycopg.OperationalError):
        overviews.get(at("2027-03-10T18:31"), fail)
    assert overviews.get(at("2027-03-10T18:31"), lambda when: {"n": 1}) == {"n": 1}


def test_a_named_database_replaces_only_the_database(monkeypatch):
    dsn = "postgresql://agent_ro:secret@host.example:5432/neondb?sslmode=require"
    monkeypatch.delenv("SORTDESK_DATABASE", raising=False)
    assert db.with_database(dsn) == dsn
    monkeypatch.setenv("SORTDESK_DATABASE", "sortdesk_live")
    got = psycopg.conninfo.conninfo_to_dict(db.with_database(dsn))
    assert got == {
        "user": "agent_ro",
        "password": "secret",
        "host": "host.example",
        "port": "5432",
        "dbname": "sortdesk_live",
        "sslmode": "require",
    }


@pytest.mark.parametrize("card", ["risk", "moves", "queue", "shift"])
def test_the_line_cards_show_the_same_floor_as_the_recorded_moment(playing, conn, monkeypatch, card):
    """With the real dates on it: a card that reads the recorded dates would find an empty floor."""
    real = clock.moment(clock.now())
    shown = json.dumps(api._line_card(card, "th", real), ensure_ascii=False, default=str)
    recorded = real - clock.shift(real)
    monkeypatch.setenv("SORTDESK_CLOCK", recorded.isoformat())
    then = json.dumps(api._line_card(card, "th", recorded), ensure_ascii=False, default=str)
    assert re.sub(r"\d+", "", shown) == re.sub(r"\d+", "", then)
    assert len(re.findall(r"\d+", shown)) == len(re.findall(r"\d+", then))
    assert "2026-12" not in shown


def test_a_fixed_moment_just_after_the_last_arrival_is_in_the_data(monkeypatch):
    monkeypatch.delenv("SORTDESK_CLOCK", raising=False)
    first, now = datetime(2026, 12, 1, tzinfo=clock.BANGKOK), clock.now()
    assert clock.reading(first, now - timedelta(minutes=9))["last"] == now
    long_ago = now - timedelta(days=5)
    assert clock.reading(first, long_ago)["last"] == long_ago


def test_a_moment_somebody_chose_is_always_in_the_range(monkeypatch):
    monkeypatch.setenv("SORTDESK_CLOCK", "2026-12-13T20:40")
    now = clock.now()
    day = timedelta(days=1)
    early, late = clock.reading(now + day, now + 2 * day), clock.reading(now - 2 * day, now - day)
    assert early["first"] == now and early["last"] == now + 2 * day
    assert late["first"] == now - 2 * day and late["last"] == now


@pytest.mark.db
def test_a_hub_whose_scans_stopped_is_told_since_when(monkeypatch):
    try:
        with db.connect() as conn:
            _, last = tools.data_range(conn)
            assert tools.last_scan(conn, last - timedelta(hours=1)) <= last - timedelta(hours=1)
    except psycopg.Error as exc:
        pytest.skip(f"no loaded database: {type(exc).__name__}")
    monkeypatch.setattr(clock, "now", lambda: last + timedelta(hours=2))
    asked = {"as_of": (last + timedelta(hours=2)).isoformat()}
    monkeypatch.setenv("SORTDESK_CLOCK", "real")
    api._overviews.clear()
    got = TestClient(api.app).get("/api/overview", params=asked).json()
    assert last <= datetime.fromisoformat(got["last_scan"]) <= last + timedelta(hours=2)
    monkeypatch.setenv("SORTDESK_CLOCK", LOOP)
    api._overviews.clear()
    assert TestClient(api.app).get("/api/overview", params=asked).json()["last_scan"] is None
    api._overviews.clear()
