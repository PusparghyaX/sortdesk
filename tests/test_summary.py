"""The end-of-shift summary. Numbers are checked against the raw scans, not against the KPI SQL it reads.

make data-small && make kpi && make test
"""

import os
from datetime import datetime, timedelta

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row
from sortdesk_app import api, db, outbox, summary, tools
from sortdesk_app.agent import BANGKOK
from sortdesk_app.planner import NOTHING_COMING

EVENING_END = datetime(2026, 12, 1, 23, 0, tzinfo=BANGKOK)  # inside every load, CI's 14 days too
MID_SHIFT = datetime(2026, 12, 1, 20, 40, tzinfo=BANGKOK)


def test_the_shift_is_the_one_running_and_the_one_that_just_ended():
    at = lambda h, m: datetime(2026, 12, 1, h, m, tzinfo=BANGKOK)  # noqa: E731
    assert summary.shift_period(at(20, 40)) == (at(15, 0), at(23, 0))
    assert summary.shift_period(at(23, 0)) == (at(15, 0), at(23, 0))  # the end belongs to the shift that ended
    assert summary.shift_period(at(23, 1))[0] == at(23, 0)


def test_a_late_truck_without_a_cause_in_the_data_says_so():
    when = datetime(2026, 12, 1, 22, 0, tzinfo=BANGKOK)
    base: summary.Summary = {
        "shift_start": when - timedelta(hours=7),
        "shift_end": when + timedelta(hours=1),
        "as_of": when + timedelta(hours=1),
        "received": 1,
        "dispatched": 1,
        "backlog": 0,
        "queues": {"unload": 0, "induct": 0, "manual_sort": 0},
        "staffing_gaps": [],
        "late_trucks": [
            {
                "trip_id": 1,
                "destination": "ตรัง",
                "destination_en": "Trang",
                "planned_departure": when,
                "departed_at": None,
                "late_minutes": 20,
                "causes": [],
            }
        ],
        "full_trucks": [],
        "moves": [],
        "confirmations": 0,
        "text": "",
        "sources": [],
        "simulated": True,
    }
    text = summary._text(base, partial=False)
    assert "ข้อมูลจำลอง" not in text and "ยังไม่ออก" in text and "ข้อมูลที่มีไม่ได้บอกสาเหตุ" in text
    assert "ไม่มีการยืนยันย้ายคนในกะนี้" in text
    english = summary._text_en(base, partial=False)
    assert "Trang" in english and "not left yet" in english and "the data gives no cause" in english


def test_a_packed_truck_is_told_as_why_it_left_late():
    row = {"down_minutes": 0, "slow_minutes": 0, "waiting_sort": 0, "not_arrived": 0}
    assert "ขึ้นของ 1,460 จากที่จุได้ 1,500" in summary._causes(row, (1460, 1500), "th")[0]["text"]
    assert "1,460 of the 1,500" in summary._causes(row, (1460, 1500), "en")[0]["text"]
    assert summary._causes(row, (1300, 1500), "th") == []


def test_a_two_minute_stop_is_not_given_as_why_a_truck_left_late():
    row = {"down_minutes": 2, "slow_minutes": 0, "waiting_sort": 0, "not_arrived": 0}
    assert summary._causes(row, None, "th") == []
    assert "stopped for 35 min" in summary._causes({**row, "down_minutes": 35}, None, "en")[0]["text"]


# ---- against a loaded database ----


@pytest.fixture(scope="module")
def conn():
    try:
        c = db.connect()
        c.execute("select 1 from kpi.sorter_outage limit 1")
    except psycopg.Error as exc:
        pytest.skip(f"no loaded database: {type(exc).__name__}")
    yield c
    c.close()


@pytest.fixture(scope="module")
def raw():
    """The simulator's raw tables, which the app's role cannot read."""
    dsn = os.environ.get("SORTDESK_DSN", "postgresql://postgres:postgres@localhost:5432/sortdesk")
    try:
        c = psycopg.connect(dsn, row_factory=dict_row)
    except psycopg.Error as exc:
        pytest.skip(f"no admin connection: {type(exc).__name__}")
    yield c
    c.close()


RAW_FLOW = """
with p as (
    select parcel_id,
        min(ts) filter (where event = 'arrive') as arrived,
        min(ts) filter (where event = 'depart') as departed
    from ops.scan_event
    where ts > %(start)s - interval '48 hours' and ts <= %(as_of)s
    group by parcel_id
)
select
    count(*) filter (where arrived > %(start)s and arrived <= %(as_of)s) as received,
    count(*) filter (where departed > %(start)s) as dispatched,
    count(*) filter (where arrived > %(as_of)s - interval '48 hours' and departed is null) as backlog
from p
"""

# a truck's departure is its first depart scan; late is more than 10 minutes after the plan
RAW_LATE = """
select o.trip_id, o.cutoff, o.planned_departure,
    floor(extract(epoch from coalesce(d.at, %(as_of)s) - o.planned_departure) / 60)::int as late_minutes,
    (select count(*) from ops.parcel p
        where p.promised_trip_id = o.trip_id
          and (select min(ts) from ops.scan_event e where e.parcel_id = p.parcel_id and e.event = 'arrive') <= o.cutoff
          and coalesce((
              select e.event::text from ops.scan_event e
              where e.parcel_id = p.parcel_id and e.event in ('sort', 'noread', 'missort') and e.ts <= o.cutoff
              order by e.ts desc limit 1), '') <> 'sort') as waiting_sort,
    (select coalesce(sum(extract(epoch from
            least(end_ts, o.cutoff) - greatest(start_ts, o.cutoff - interval '3 hours'))), 0)
        from ops.sorter_state
        where state = 'down' and start_ts < o.cutoff and end_ts > o.cutoff - interval '3 hours') / 60 as down_minutes
from ops.outbound_trip o
left join lateral (
    select min(ts) as at from ops.scan_event where event = 'depart' and trip_id = o.trip_id and ts <= %(as_of)s
) d on true
where (d.at > %(start)s
       or d.at is null and o.planned_departure > %(start)s - interval '8 hours' and o.planned_departure <= %(as_of)s)
  and coalesce(d.at, %(as_of)s) > o.planned_departure + interval '10 minutes'
order by o.planned_departure
"""


@pytest.mark.db
@pytest.mark.parametrize("as_of", [EVENING_END, MID_SHIFT], ids=["end of shift", "mid shift"])
def test_flow_and_backlog_match_the_raw_scans(conn, raw, as_of):
    start, _ = summary.shift_period(as_of)
    want = raw.execute(RAW_FLOW, {"start": start, "as_of": as_of}).fetchone()
    got = summary.end_of_shift(conn, as_of)
    assert (got["received"], got["dispatched"], got["backlog"]) == (
        want["received"],
        want["dispatched"],
        want["backlog"],
    )
    assert got["received"] > 0


@pytest.mark.db
def test_the_backlog_includes_every_queue(conn):
    got = summary.end_of_shift(conn, EVENING_END)
    assert sum(got["queues"].values()) <= got["backlog"]
    # sorted parcels wait for their truck, the rest are in a queue or on the belt: nothing is unaccounted for
    unsorted = got["backlog"] - got["ready"]
    assert got["ready"] > 0 and sum(got["queues"].values()) <= unsorted <= sum(got["queues"].values()) * 1.1 + 500


@pytest.mark.db
@pytest.mark.parametrize("as_of", [EVENING_END, MID_SHIFT], ids=["end of shift", "mid shift"])
def test_late_trucks_and_their_causes_match_the_raw_scans(conn, raw, as_of):
    start, _ = summary.shift_period(as_of)
    want = raw.execute(RAW_LATE, {"start": start, "as_of": as_of}).fetchall()
    got = summary.end_of_shift(conn, as_of)["late_trucks"]
    assert want or as_of == MID_SHIFT  # an empty list on both sides would prove nothing
    assert [t["trip_id"] for t in got] == [w["trip_id"] for w in want]
    for t, w in zip(got, want, strict=True):
        assert t["late_minutes"] == w["late_minutes"]
        texts = " ".join(c["text"] for c in t["causes"])
        assert (f"รอคัด {w['waiting_sort']:,} ชิ้น" in texts) == (w["waiting_sort"] > 0)
        if w["down_minutes"] >= summary.LEAST_STOP_MIN:
            assert f"หยุด {int(w['down_minutes'])} นาที" in texts
        elif w["down_minutes"] == 0:
            assert "หยุด" not in texts


@pytest.mark.db
def test_nothing_after_the_asked_time_is_used(conn):
    mid, end = summary.end_of_shift(conn, MID_SHIFT), summary.end_of_shift(conn, EVENING_END)
    assert mid["received"] <= end["received"] and mid["dispatched"] <= end["dispatched"]
    assert all(t["planned_departure"] <= MID_SHIFT for t in mid["late_trucks"])
    assert all(t["departed_at"] is None or t["departed_at"] <= MID_SHIFT for t in mid["late_trucks"])


@pytest.fixture
def clean_up_moves():
    dsn = os.environ.get("SORTDESK_DSN", "postgresql://postgres:postgres@localhost:5432/sortdesk")

    def delete():
        with psycopg.connect(dsn) as admin:
            admin.execute("delete from app.outbox where moves_until >= '2031-01-01'")

    delete()
    yield
    delete()


@pytest.mark.db
def test_confirmed_moves_are_listed_for_their_own_shift_only(conn, clean_up_moves, monkeypatch):
    monkeypatch.setattr(api.tools, "queues", lambda c, at: {"unload": 0, "induct": 7000, "manual_sort": 0})
    monkeypatch.setattr(api.tools, "heads", lambda c, at: {"unload": 4, "induct": 3, "manual_sort": 2})
    due = {"cutoff": datetime(2031, 1, 5, 21, 40, tzinfo=BANGKOK), "waiting": 3500, "ahead": 7000}
    monkeypatch.setattr(api.tools, "outlook", lambda c, at: {**NOTHING_COMING, "trucks": [due]})
    client = TestClient(api.app)
    suggestion = client.post("/api/moves", json={"as_of": "2031-01-05T20:40"}).json()
    assert client.post(f"/api/approvals/{suggestion['thread_id']}", json={"approve": True}).status_code == 200

    at = lambda h, m: datetime(2031, 1, 5, h, m, tzinfo=BANGKOK)  # noqa: E731
    before, ending, after = (summary.end_of_shift(conn, at(h, m)) for h, m in [(20, 0), (23, 0), (23, 1)])
    assert before["confirmations"] == 0 and before["moves"] == []
    assert ending["confirmations"] == 1 and ending["moves"] == suggestion["moves"]
    assert "ย้ายคนที่ยืนยันแล้ว 1 ครั้ง" in ending["text"]
    assert after["confirmations"] == 0  # 23:01 is the next shift


@pytest.mark.db
def test_people_moved_to_a_short_role_are_told_with_the_gap(conn):
    end = datetime(2026, 12, 13, 23, 0, tzinfo=BANGKOK)
    before = summary._staff_gaps(conn, end, end, [], "en")
    if not any(g.startswith("induct ") for g in before):
        pytest.skip("needs the loaded 13 December")
    after = summary._staff_gaps(conn, end, end, [{"from_role": "manual_sort", "to_role": "induct", "people": 2}], "en")
    [told] = [g for g in after if g.startswith("induct ")]
    assert told in [f"{g} (2 moved in since)" for g in before]


@pytest.mark.db
def test_on_the_demo_an_earlier_moment_can_be_decided_after_a_later_one(conn, clean_up_moves, monkeypatch):
    # only the demo database lets the app delete, so this one connects as the loader
    monkeypatch.setenv("OUTBOX_DSN", os.environ.get("SORTDESK_DSN", "postgresql://postgres:postgres@localhost:5432/sortdesk"))
    monkeypatch.setenv("SORTDESK_OUTBOX_KEEP_MINUTES", "30")
    monkeypatch.setattr(api.tools, "queues", lambda c, at: {"unload": 0, "induct": 7000, "manual_sort": 0})
    monkeypatch.setattr(api.tools, "heads", lambda c, at: {"unload": 4, "induct": 3, "manual_sort": 2})
    due = {"cutoff": datetime(2031, 1, 5, 21, 40, tzinfo=BANGKOK), "waiting": 3500, "ahead": 7000}
    monkeypatch.setattr(api.tools, "outlook", lambda c, at: {**NOTHING_COMING, "trucks": [due]})
    client = TestClient(api.app)
    suggest = lambda at: client.post("/api/moves", json={"as_of": f"2031-01-05T{at}"}).json()["thread_id"]  # noqa: E731
    confirm = lambda thread: client.post(f"/api/approvals/{thread}", json={"approve": True}).status_code  # noqa: E731
    assert confirm(suggest("20:56")) == 200
    # the clock is set back: the page starts every visit at the same moment
    first, second = suggest("20:41"), suggest("20:41")
    assert confirm(first) == 200
    assert confirm(second) == 409  # made before the last confirmation, so it did not count it


@pytest.mark.db
def test_on_the_demo_an_earlier_decision_replaces_the_later_ones(clean_up_moves, monkeypatch):
    # only the demo database lets the app delete, so this one connects as the loader
    monkeypatch.setenv("OUTBOX_DSN", os.environ.get("SORTDESK_DSN", "postgresql://postgres:postgres@localhost:5432/sortdesk"))
    monkeypatch.setenv("SORTDESK_OUTBOX_KEEP_MINUTES", "30")
    until = datetime(2031, 1, 5, 23, 0, tzinfo=BANGKOK).isoformat()
    add = lambda name, since, seen: outbox.add(  # noqa: E731
        name, "m", {"moves": [], "since": f"2031-01-05T{since}:00+07:00", "until": until, "seen": seen}
    )
    add("replay-late", "20:56", 0)
    add("replay-early", "20:41", 0)
    with outbox.connect() as c:
        left = c.execute("select thread_id from app.outbox where moves_until = %s", (until,)).fetchall()
    assert [r["thread_id"] for r in left] == ["replay-early"]


@pytest.mark.db
def test_the_page_can_ask_for_a_summary(clean_up_moves):
    client = TestClient(api.app)
    got = client.get("/api/summary", params={"as_of": "2026-12-01T23:00"}).json()  # no zone: Bangkok time
    assert got["simulated"] is True and got["text"].startswith("สรุปกะ 15:00–23:00")
    assert got["shift_start"].startswith("2026-12-01T15:00:00+07:00")
    assert {"kpi.truck", "kpi.confirmed_move", "kpi.parcel_progress"} <= set(got["sources"])


@pytest.mark.db
def test_the_shift_board_steps_every_five_minutes_and_ends_at_the_summary(conn):
    start, end = summary.shift_period(MID_SHIFT)
    board = tools.shift_board(conn, MID_SHIFT, start, end)
    flow = board["flow"]
    assert flow[0]["at"] == start and flow[-1]["at"] == MID_SHIFT
    assert all(timedelta(0) < b["at"] - a["at"] <= timedelta(minutes=5) for a, b in zip(flow, flow[1:]))
    assert (flow[0]["received"], flow[0]["sorted"], flow[0]["dispatched"]) == (0, 0, 0)
    shift = summary.end_of_shift(conn, MID_SHIFT)
    assert (flow[-1]["received"], flow[-1]["dispatched"]) == (shift["received"], shift["dispatched"])
    # what waits only changes by what came in and what got sorted
    for a, b in zip(flow, flow[1:]):
        assert b["waiting"] - a["waiting"] == (b["received"] - a["received"]) - (b["sorted"] - a["sorted"])
    assert set(board["planned_heads"]) >= {"unload", "induct", "manual_sort"}
    assert all(start <= o["start"] <= o["end"] <= MID_SHIFT for o in board["outages"])
    # yesterday's line is the whole of the same shift a day before, as its own board had it at the end
    day = timedelta(days=1)
    before = tools.shift_board(conn, end - day, start - day, end - day)
    assert board["yesterday"] == [p["waiting"] for p in before["flow"]]
    assert len(board["yesterday"]) == 8 * 12 + 1


@pytest.mark.db
def test_the_overview_carries_what_the_page_shows_on_opening():
    got = TestClient(api.app).get("/api/overview", params={"as_of": "2026-12-01T20:40"}).json()
    assert got["simulated"] is True
    flow = got["board"]["flow"]  # the chart runs over the chosen shift
    assert (flow[0]["at"][11:16], flow[-1]["at"][11:16]) == ("15:00", "20:40")
    waiting = [t["waiting_sort"] for t in got["trips"]]
    assert waiting == sorted(waiting, reverse=True) and got["trips"]
    assert set(got["heads"]) == {"unload", "induct", "manual_sort", "load"}
