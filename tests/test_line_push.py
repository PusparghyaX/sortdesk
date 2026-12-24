"""The alerts the online demo sends on its own: what is news, how often, and that nothing goes out twice."""

import os
from datetime import datetime, timedelta

import httpx
import psycopg
import pytest
from fastapi.testclient import TestClient
from sortdesk_app import api, line_push, outbox, tools
from sortdesk_app.agent import BANGKOK

AT = datetime(2026, 11, 10, 20, 40, tzinfo=BANGKOK)
LATE: tools.TripRisk = {
    "trip_id": 1,
    "hub_en": "Chiang Mai",
    "hub_th": "เชียงใหม่",
    "cutoff": AT + timedelta(minutes=25),
    "promised": 4738,
    "not_arrived": 0,
    "waiting_sort": 1259,
    "sorted": 3479,
    "on_time": "late",
    "sorted_by": AT + timedelta(minutes=99),
}
MOVE = {"from_role": "unload", "to_role": "induct", "people": 2, "hours_before": 1.0, "hours_after": 0.7}


class Floor:
    """A floor the test can change, LINE as a list of what it got, and the record kept in memory."""

    def __init__(self, monkeypatch):
        self.trips, self.stop, self.sent, self.status, self.record = [LATE], None, [], 200, {}
        self.at = AT
        monkeypatch.setattr(line_push.httpx, "post", self.post)
        monkeypatch.setattr(outbox, "pushed", lambda keys: {k for k in keys if k in self.record})
        monkeypatch.setattr(outbox, "note_pushed", lambda keys, text: self.record.update(dict.fromkeys(keys, self.at)))
        monkeypatch.setattr(outbox, "pushes", self.pushes)

    def pushes(self, kinds, since):
        times = {t for k, t in self.record.items() if k.startswith(tuple(kinds)) and t >= since}
        return {"n": len(times), "last": max(times, default=None)}

    def post(self, url, json, headers, timeout):
        self.sent.append((json["to"], json["messages"][0]["altText"], headers["X-Line-Retry-Key"], json))
        return httpx.Response(self.status, json={})

    def check(self, minutes=0):
        self.at += timedelta(minutes=minutes)
        reader = line_push.Reader(
            trips=lambda: self.trips,
            moves=lambda: [MOVE],
            stop=lambda: self.stop,
            ended_shift=lambda: self.at.replace(hour=15, minute=0),
            report=lambda ended: {"type": "flex", "altText": f"สรุปกะ {ended:%H:%M}", "contents": {}},
        )
        return line_push.check(self.at, "U1", "token", reader, None)


@pytest.fixture
def floor(monkeypatch):
    return Floor(monkeypatch)


def test_a_truck_at_risk_is_told_once_with_who_to_move(floor):
    assert floor.check() == ["trucks"]
    to, alt, _, body = floor.sent[0]
    assert to == "U1" and "เชียงใหม่ 21:05" in alt and "ขนลง → ป้อนสายพาน 2 คน" in str(body)
    assert floor.check(30) == []
    floor.trips = [LATE, {**LATE, "trip_id": 2, "hub_th": "ลำปาง"}]
    assert floor.check(5) == ["trucks"] and "เชียงใหม่" not in floor.sent[1][1]  # only the new one


def test_trucks_wait_for_the_gap_and_for_the_day(floor):
    floor.at = AT.replace(hour=15, minute=30)
    floor.record["push:shift:" + AT.replace(hour=15, minute=0).isoformat()] = floor.at
    for n in range(40):
        floor.trips = [{**LATE, "trip_id": n}]
        floor.check(10)
    assert len(floor.sent) == line_push.TRUCK_CARDS_A_DAY
    assert floor.at.hour == 22
    floor.stop = {"start": floor.at - timedelta(minutes=9), "ended": None}
    assert floor.check() == []  # nobody is woken for an alert at night


def test_there_are_at_most_six_alerts_a_day(floor):
    floor.at, floor.trips = AT.replace(hour=16), []
    for _ in range(5):
        began = floor.at
        floor.stop = {"start": began, "ended": None}
        floor.check(10)
        floor.stop = {"start": began, "ended": floor.at + timedelta(minutes=5)}
        floor.check(10)
    urgent = [alt for _, alt, _, _ in floor.sent if "เครื่องคัดแยก" in alt]
    assert len(urgent) == line_push.URGENT_A_DAY


def test_a_stop_is_told_after_five_minutes_and_so_is_the_end_of_it(floor):
    began = AT - timedelta(minutes=3)
    floor.stop = {"start": began, "ended": None}
    assert floor.check() == []  # a short stop holds nothing up, and the trucks would only say the same
    assert floor.check(5) == ["stop"] and floor.check(5) == []
    floor.stop, floor.trips = {"start": began, "ended": floor.at}, []
    assert floor.check(5) == ["back"] and floor.check(5) == []


def test_a_stop_nobody_was_told_about_is_not_said_to_be_over(floor):
    floor.trips, floor.stop = [], {"start": AT - timedelta(minutes=9), "ended": AT - timedelta(minutes=2)}
    assert floor.check() == []


def test_each_shift_is_reported_once_at_any_hour_but_not_long_after(floor):
    floor.trips, floor.at = [], AT.replace(hour=15, minute=3)
    assert floor.check() == ["shift"] and floor.check(20) == []
    late = Floor.__new__(Floor)
    late.__dict__.update(floor.__dict__, record={}, at=AT.replace(hour=18, minute=5))
    assert late.check() == []


def test_the_report_of_the_night_waits_for_the_morning(floor, monkeypatch):
    floor.trips, floor.at = [], AT.replace(hour=6, minute=50)
    night = (floor.at - timedelta(days=1)).replace(hour=23, minute=0)
    reader = line_push.Reader(
        trips=lambda: [], moves=lambda: [], stop=lambda: None, ended_shift=lambda: night,
        report=lambda ended: {"altText": f"{ended:%H:%M}"},
    )  # fmt: skip
    assert line_push.check(floor.at, "U1", "token", reader, None) == ["shift"]


def test_the_end_of_a_stop_and_the_trucks_it_leaves_late_are_one_message(floor):
    began = AT - timedelta(minutes=30)
    floor.trips, floor.stop = [], {"start": began, "ended": None}
    assert floor.check() == ["stop"]
    floor.stop, floor.trips = {"start": began, "ended": floor.at}, [LATE]
    assert floor.check(5) == ["back"] and "เชียงใหม่" in str(floor.sent[-1][3])
    assert floor.check(30) == []


@pytest.mark.parametrize(
    ("truck", "sent"),
    [
        ({"will_miss": 9}, []),
        ({"will_miss": 10}, ["trucks"]),
        ({"on_time": "stopped", "will_miss": None}, []),
        ({"on_time": "full", "left_behind": 40, "capacity": 900}, ["trucks"]),
    ],
)
def test_a_truck_card_needs_ten_parcels_that_will_be_late(floor, truck, sent):
    floor.trips = [{**LATE, **truck}]
    assert floor.check() == sent


@pytest.mark.parametrize(("people", "told"), [(1, (6, 3)), (2, (3, 1)), (5, (1, 0)), (40, (1, 0))])
def test_a_group_counts_once_for_each_person_in_it(monkeypatch, people, told):
    line_push._members.cache_clear()
    asked = []

    def get(url, **_):
        asked.append(url)
        return httpx.Response(200, json={"count": people}, request=httpx.Request("GET", url))

    monkeypatch.setattr(line_push.httpx, "get", get)
    day = AT.date()
    assert line_push.allowance("C9", "token", day) == told and asked[0].endswith("/v2/bot/group/C9/members/count")
    assert line_push.allowance("U1", "token", day) == (6, 3) and len(asked) == 1


def test_a_message_line_did_not_take_is_tried_again_with_the_same_key(floor):
    floor.status = 500
    assert floor.check() == [] and floor.record == {}
    floor.status = 409  # LINE says it already has it
    assert floor.check(20) == ["trucks"] and floor.sent[0][2] == floor.sent[1][2]


def test_the_check_is_off_without_a_chat_and_does_not_touch_the_database(monkeypatch):
    monkeypatch.setattr(api, "LINE_TOKEN", "token")
    monkeypatch.setattr(api, "LINE_ALERT_TO", "")
    monkeypatch.setattr(api, "_floor_reader", lambda at: pytest.fail("read the floor"))
    assert TestClient(api.app).post("/api/line/check").json() == {"status": "off", "sent": []}
    monkeypatch.setattr(api, "LINE_ALERT_TO", "U1")  # and a fixed clock has no news
    assert TestClient(api.app).post("/api/line/check").json()["status"] == "off"


def test_calling_the_check_often_looks_only_once(monkeypatch):
    monkeypatch.setenv("SORTDESK_CLOCK", "2026-11-04T07:00/2026-11-18T07:00")
    monkeypatch.setattr(api, "LINE_TOKEN", "token")
    monkeypatch.setattr(api, "LINE_ALERT_TO", "U1")
    monkeypatch.setattr(api, "push_gate", line_push.Gate())
    monkeypatch.setattr(line_push, "check", lambda at, to, token, floor, board: ["shift"])
    client = TestClient(api.app)
    assert client.post("/api/line/check").json() == {"status": "checked", "sent": ["shift"]}
    assert client.post("/api/line/check").json() == {"status": "too soon", "sent": []}


def test_the_app_looks_by_itself_in_the_day_and_survives_a_bad_look(monkeypatch):
    hours, looked = iter([3, 7, 23]), []

    def look():
        looked.append(1)
        raise RuntimeError("database asleep")

    def sleep(seconds):
        if seconds == 1200 and sleep.left == 0:
            raise StopIteration
        sleep.left -= seconds == 1200

    sleep.left = 2
    monkeypatch.setattr(api, "now", lambda: datetime(2026, 11, 5, next(hours), 5, tzinfo=BANGKOK))
    monkeypatch.setattr(api, "line_check", look)
    monkeypatch.setattr(api.time, "sleep", sleep)
    with pytest.raises(StopIteration):
        api._check_line_every(1200)
    assert len(looked) == 2  # not at 03:05


@pytest.fixture
def database():
    dsn = os.environ.get("SORTDESK_DSN", "postgresql://postgres:postgres@localhost:5432/sortdesk")
    try:
        admin = psycopg.connect(dsn, autocommit=True)
        admin.execute("select 1 from app.outbox limit 1")
    except psycopg.Error as exc:
        pytest.skip(f"no database: {type(exc).__name__}")
    yield admin
    admin.execute("delete from app.outbox where thread_id like 'push:test%'")
    admin.close()


@pytest.mark.db
def test_what_was_pushed_is_remembered_and_never_shown_as_a_confirmed_message(database):
    since = datetime.now(BANGKOK) - timedelta(minutes=1)
    outbox.note_pushed(["push:test:1", "push:test:2"], "สองคัน")
    outbox.note_pushed(["push:test:3"], "หนึ่งคัน")
    assert outbox.pushed(["push:test:1", "push:test:9"]) == {"push:test:1"}
    counted = outbox.pushes(["push:test:"], since)
    assert counted["n"] == 2 and counted["last"] > since  # two messages, three pieces of news
    assert not [r for r in outbox.recent(100) if r["channel"] == outbox.PUSHED]
    assert not [r for r in outbox.unsent(1000) if r["message"] in ("สองคัน", "หนึ่งคัน")]


@pytest.mark.db
def test_the_last_stop_is_read_as_it_was_known_at_that_moment(database):
    row = database.execute(
        "select start_ts, end_ts from kpi.sorter_outage where state = 'down' order by start_ts limit 1"
    ).fetchone()
    if row is None:
        pytest.skip("this hub had no stop")
    start, end = row
    during = tools.sorter_stop(_as_agent(), start + timedelta(minutes=1))
    after = tools.sorter_stop(_as_agent(), end)
    assert during == {"start": start, "ended": None} and after == {"start": start, "ended": end}


def _as_agent():
    return psycopg.connect(
        os.environ.get("AGENT_DSN", "postgresql://agent_ro:agent_ro@localhost:5432/sortdesk"),
        row_factory=psycopg.rows.dict_row,
    )


@pytest.mark.db
@pytest.mark.parametrize(
    ("minute", "start", "ended"),
    # a short stop inside a long one: the long one goes on when the short one is over
    [(35, 10, None), (38, 10, None), (45, 10, None), (55, 10, 50)],
)
def test_a_stop_that_goes_on_counts_before_one_that_is_over(minute, start, ended, monkeypatch):
    rows = "(values ('down', '2026-11-16 14:10+07'::timestamptz, '2026-11-16 14:50+07'::timestamptz), "
    rows += "('down', '2026-11-16 14:37+07', '2026-11-16 14:40+07')) as o(state, start_ts, end_ts)"
    monkeypatch.setattr(tools, "STOP_SQL", tools.STOP_SQL.replace("kpi.sorter_outage", rows))
    at = datetime(2026, 11, 16, 14, 0, tzinfo=BANGKOK)
    try:
        got = tools.sorter_stop(_as_agent(), at + timedelta(minutes=minute))
    except psycopg.OperationalError as exc:
        pytest.skip(f"no database: {type(exc).__name__}")
    assert got == {"start": at + timedelta(minutes=start), "ended": ended and at + timedelta(minutes=ended)}
