"""The demo's cap on questions sent to the model."""

from datetime import date, datetime
from pathlib import Path

from sortdesk_app import api, limits


class Clock:
    def __init__(self) -> None:
        self.now = 0.0
        self.day = date(2026, 12, 16)

    def __call__(self) -> float:
        return self.now


def make(per_hour=None, per_day=None):
    clock = Clock()
    return limits.ModelLimits(per_hour, per_day, clock=clock, today=lambda: clock.day), clock


def test_no_limit_when_nothing_is_set():
    lim, _ = make()
    assert all(lim.take("a") is None for _ in range(500))


def test_each_visitor_has_their_own_hour():
    lim, clock = make(per_hour=2)
    assert lim.take("a") is None and lim.take("a") is None
    assert lim.take("a") == "hour"
    assert lim.take("b") is None
    clock.now = 3599
    assert lim.take("a") == "hour"
    assert lim.wait_minutes("a") == 1
    clock.now = 3600
    assert lim.take("a") is None


def test_a_refused_question_does_not_count():
    lim, clock = make(per_hour=1, per_day=5)
    lim.take("a")
    for _ in range(10):
        assert lim.take("a") == "hour"
    for visitor in "bcde":
        assert lim.take(visitor) is None
    assert lim.take("f") == "day"


def test_the_day_count_starts_again_on_a_new_bangkok_day():
    lim, clock = make(per_day=1)
    assert lim.take("a") is None
    assert lim.take("b") == "day"
    clock.day = date(2026, 12, 17)
    assert lim.take("b") is None


def test_a_used_up_day_says_when_the_ai_is_back():
    def at(hhmm, month=12):
        return datetime.fromisoformat(f"2026-{month:02}-24T{hhmm}+07:00")

    def back(zone, now):
        return limits.next_day(zone, now).astimezone(api.clock.BANGKOK).strftime("%d %H:%M")

    # Gemini's day ends at midnight Pacific time: 15:00 in Bangkok, 14:00 in summer
    assert back(limits.GEMINI_DAY, at("10:00")) == "24 15:00"
    assert back(limits.GEMINI_DAY, at("20:40")) == "25 15:00"
    assert back(limits.GEMINI_DAY, at("10:00", month=7)) == "24 14:00"
    assert back(api.clock.BANGKOK, at("20:40")) == "25 00:00"


def test_over_the_limit_the_fixed_query_answers_with_a_note(monkeypatch):
    from test_app import TRIP, FakeConn  # same fakes as the API tests

    monkeypatch.setattr(api.db, "connect", lambda as_of=None: FakeConn())
    monkeypatch.setattr(api.tools, "trips_by_risk", lambda conn, as_of, hours=3, limit=5: [TRIP])
    monkeypatch.setattr(api.tools, "confirmed_moves", lambda conn, as_of: [])
    monkeypatch.setattr(api.tools, "queues", lambda conn, as_of: {})
    monkeypatch.setattr(api.tools, "heads", lambda conn, as_of: {})
    monkeypatch.setattr(api.tools, "waiting", lambda conn, as_of: {"to_sort": 0, "to_load": 0})
    monkeypatch.setattr(api.tools, "own_data", lambda conn: False)
    monkeypatch.setattr(api.tools, "sorter_stop", lambda conn, as_of: None)
    monkeypatch.setattr(api, "_hubs", lambda: ())

    def no_call(question, config):
        raise AssertionError("the model graph must not run over the limit")

    monkeypatch.setattr(api, "model", ("gemini-test", lambda messages: {}))
    monkeypatch.setattr(api.graph, "invoke", no_call)
    lim, _ = make(per_hour=1)
    lim.take("testclient")  # the address TestClient sends from
    monkeypatch.setattr(api, "model_limits", lim)

    from fastapi.testclient import TestClient

    r = TestClient(api.app).post("/api/ask", json={"question": "รถคันไหนจะไม่ทัน", "as_of": "2026-12-13T20:40"})
    assert r.status_code == 200
    body = r.json()
    assert body["model"] is None
    assert "เชียงใหม่" in body["text"]
    assert "1 ครั้งต่อชั่วโมง" in body["text"] and "60 นาที" in body["text"]


def test_a_visitor_cannot_pass_for_another_with_a_made_up_forwarded_address(monkeypatch):
    from fastapi.testclient import TestClient

    seen = []
    monkeypatch.setattr(api, "_run_ask", lambda q, at, hours, who, said: seen.append(who) or 1 / 0)
    client = TestClient(api.app, raise_server_exceptions=False)

    def visitor(**headers):
        sent = {k.replace("_", "-"): v for k, v in headers.items()}
        client.post("/api/ask", json={"question": "รถคันไหนจะไม่ทัน", "as_of": "2026-12-13T20:40"}, headers=sent)
        return seen[-1]

    assert visitor(x_forwarded_for="1.1.1.1", cf_connecting_ip="1.1.1.1") == "testclient"
    monkeypatch.setenv("SORTDESK_CLIENT_IP_HEADER", "CF-Connecting-IP")
    assert visitor(x_forwarded_for="1.1.1.1", cf_connecting_ip="9.9.9.9") == "9.9.9.9"
    assert visitor(x_forwarded_for="1.1.1.1") == "testclient"


def test_the_online_image_does_not_let_the_visitor_choose_their_address():
    dockerfile = (Path(__file__).parents[1] / "deploy" / "Dockerfile").read_text()
    command = next(line for line in dockerfile.splitlines() if line.startswith("CMD"))
    assert "forwarded-allow-ips" not in command and "SORTDESK_CLIENT_IP_HEADER=CF-Connecting-IP" in dockerfile


def test_requests_per_minute_are_counted_per_visitor():
    clock = Clock()
    lim = limits.RequestLimit(2, clock=clock)
    assert [lim.allows("a") for _ in range(3)] == [True, True, False]
    assert lim.allows("b")
    clock.now = 60
    assert lim.allows("a")
    assert all(limits.RequestLimit().allows("a") for _ in range(500))


def test_too_many_requests_get_429_but_the_health_check_and_line_do_not(monkeypatch):
    from fastapi.testclient import TestClient

    monkeypatch.setattr(api, "request_limit", limits.RequestLimit(0))
    client = TestClient(api.app)
    refused = client.get("/api/outbox")
    assert refused.status_code == 429 and refused.headers["retry-after"] == "60"
    assert client.get("/api/health").status_code != 429
    assert client.post("/api/line/webhook").status_code == 404
