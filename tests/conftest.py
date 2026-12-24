import os
import uuid

import psycopg
import pytest

# Tests never call the real model, whatever the shell or .env holds.
os.environ.pop("GEMINI_API_KEY", None)

from sortdesk_app import accounts, api  # noqa: E402

LOADER_DSN = "postgresql://postgres:postgres@localhost:5432/sortdesk"
PASSWORD = "a long enough password"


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
