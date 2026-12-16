"""The demo's cap on questions sent to the model."""

from datetime import date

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


def test_over_the_limit_the_fixed_query_answers_with_a_note(monkeypatch):
    from test_app import TRIP, FakeConn  # same fakes as the API tests

    monkeypatch.setattr(api.db, "connect", lambda: FakeConn())
    monkeypatch.setattr(api.tools, "trips_by_risk", lambda conn, as_of, hours=3, limit=5: [TRIP])
    monkeypatch.setattr(api.tools, "confirmed_moves", lambda conn, as_of: [])

    def no_call(question, config):
        raise AssertionError("the model graph must not run over the limit")

    monkeypatch.setattr(api, "model", ("gemini-test", lambda messages: {}))
    monkeypatch.setattr(api.graph, "invoke", no_call)
    lim, _ = make(per_hour=1)
    lim.take("testclient")  # the address TestClient sends from
    monkeypatch.setattr(api, "model_limits", lim)

    from fastapi.testclient import TestClient

    r = TestClient(api.app).post("/api/ask", json={"question": "?", "as_of": "2026-12-13T20:40"})
    assert r.status_code == 200
    body = r.json()
    assert body["model"] is None
    assert "เชียงใหม่" in body["text"]
    assert "1 ครั้งต่อชั่วโมง" in body["text"] and "60 นาที" in body["text"]
