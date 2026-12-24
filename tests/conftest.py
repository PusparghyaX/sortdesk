import os
import uuid
from datetime import timedelta

import psycopg
import pytest

# Tests never call the real model, whatever the shell or .env holds.
os.environ.pop("GEMINI_API_KEY", None)

from sortdesk_app import accounts, answers, api  # noqa: E402
from sortdesk_app.planner import NOTHING_COMING  # noqa: E402
from sortdesk_app.question import Hub  # noqa: E402

LOADER_DSN = "postgresql://postgres:postgres@localhost:5432/sortdesk"
PASSWORD = "a long enough password"


def told_by(trips, question, at, history=(), floor=None):
    """The fixed answer over these trucks, which all leave a quarter of an hour after their cut-off."""

    def rounds(now, hubs, since, until):
        quarter = timedelta(minutes=15)
        return [
            {**t, "planned_departure": t["cutoff"] + quarter, "departed_at": None, "missed": 0}
            for t in sorted(trips, key=lambda t: t["cutoff"])
            if t["hub_en"] in [h.en for h in hubs] and since < t["cutoff"] <= until
        ]

    desk = answers.Desk(
        trips=lambda now, hours, limit: [t for t in trips if t["cutoff"] <= now + timedelta(hours=hours)][:limit],
        floor=lambda now: floor or {"queues": {}, "heads": {}, "confirmed": [], "seen": 0},
        outlook=lambda now: NOTHING_COMING,
        rounds=rounds,
        connect=lambda now: pytest.fail("this answer should not need the database"),
        hubs=lambda: [Hub(t["hub_th"], t["hub_en"]) for t in trips],
    )
    state = {"question": question, "as_of": at.isoformat(), "hours": 3, "history": list(history)}
    return answers.reply(state, desk)


@pytest.fixture
def people(monkeypatch):
    """A manager and a lead of this test only. Accounts already in the database are closed meanwhile."""
    monkeypatch.setattr(accounts, "_anyone", False)
    monkeypatch.setattr(api, "_tries_here", accounts.Tries(10))
    monkeypatch.setattr(api, "_tries_from", accounts.Tries(100))
    monkeypatch.setattr(api, "_tries_for", accounts.Tries(30))
    try:
        if not accounts.ready():
            pytest.skip("the database has no accounts")
        admin = psycopg.connect(os.environ.get("SORTDESK_DSN", LOADER_DSN), autocommit=True)
    except psycopg.Error as exc:
        pytest.skip(f"no loaded database: {type(exc).__name__}")
    tag = "t" + uuid.uuid4().hex[:8]
    others = [r[0] for r in admin.execute("select account_id from app.account where not disabled")]
    hub = admin.execute("select name from app.hub").fetchone()
    admin.execute("update app.account set disabled = true where account_id = any(%s)", (others,))
    try:
        accounts.add(f"{tag}.boss", "สมหญิง", "manager", PASSWORD)
        accounts.add(f"{tag}.lead", "สมชาย", "lead", PASSWORD)
        yield tag
    finally:
        admin.execute("delete from app.account where username like %s", (tag + "%",))
        admin.execute("update app.account set disabled = false where account_id = any(%s)", (others,))
        admin.execute("delete from app.hub")
        if hub:
            admin.execute("insert into app.hub (name) values (%s)", hub)
        admin.close()
        accounts._seen.clear()
