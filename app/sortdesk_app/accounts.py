"""Who is signed in. A name for every order, and settings only a manager may change.

SORTDESK_ACCESS decides who gets in:

    open      anyone may look and order, signed in or not (the online demo). Also when unset
    members   nothing is shown before signing in, for a hub that uses it for real

The tables are in db/init/03_accounts.sql. A database without them works as before, with nobody signed in.
The first account is made on the server, since nobody can sign in yet to make one:

    python -m sortdesk_app.accounts add USERNAME --name "NAME" --manager
"""

import argparse
import base64
import getpass
import hashlib
import hmac
import os
import re
import secrets
import sys
import threading
import time
from collections import deque
from collections.abc import Callable
from typing import Any, Literal

import psycopg
from typing_extensions import TypedDict

from . import outbox

Role = Literal["lead", "manager"]
USERNAME = re.compile(r"[a-z0-9._-]{2,40}")
LEAST_PASSWORD = 10
COOKIE = "sortdesk_session"
SIGNED_IN_HOURS = 12  # a shift and the handover around it; the computers in a hub are shared
# 16 MB and about 50 ms for each try
_N, _R, _P = 2**14, 8, 1


class Account(TypedDict):
    account_id: int
    username: str
    name: str
    role: Role
    disabled: bool


class Taken(Exception):
    """Another account has this username."""


class LastManager(Exception):
    """The change would leave nobody who may change the settings."""


def members_only() -> bool:
    value = os.environ.get("SORTDESK_ACCESS", "").strip() or "open"
    if value not in ("open", "members"):
        raise ValueError("SORTDESK_ACCESS must be open or members")
    return value == "members"


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    key = hashlib.scrypt(password.encode(), salt=salt, n=_N, r=_R, p=_P)
    return f"scrypt${_N}${_R}${_P}${base64.b64encode(salt).decode()}${base64.b64encode(key).decode()}"


def matches(password: str, stored: str) -> bool:
    _, n, r, p, salt, key = stored.split("$")
    got = hashlib.scrypt(password.encode(), salt=base64.b64decode(salt), n=int(n), r=int(r), p=int(p))
    return hmac.compare_digest(got, base64.b64decode(key))


# checked when there is no such account, so that the time an answer takes does not tell which names exist
_NOBODY = hash_password(secrets.token_urlsafe(16))

_FIELDS = "account_id, username, name, role, disabled"
_READY_AGAIN_S = 60.0
_ready: tuple[bool, float] | None = None


def ready() -> bool:
    """Whether the database has the tables and lets the app use them. A yes is kept, a no is asked again."""
    global _ready
    if _ready and (_ready[0] or time.monotonic() - _ready[1] < _READY_AGAIN_S):
        return _ready[0]
    with outbox.connect() as conn:
        row = conn.execute(
            "select coalesce(has_table_privilege(to_regclass('app.handover_note'), 'select'), false) as there"
        ).fetchone()
    _ready = (bool(row and row["there"]), time.monotonic())
    return _ready[0]


def _digest(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


class Tries:
    """At most `most` failed sign-ins for one key in `window` seconds."""

    def __init__(self, most: int, window: float = 900, now: Callable[[], float] = time.monotonic) -> None:
        self.most, self.window, self._now = most, window, now
        self._lock = threading.Lock()
        self._failed: dict[str, deque[float]] = {}

    def blocked(self, key: str) -> bool:
        with self._lock:
            seen = self._failed.get(key)
            while seen and self._now() - seen[0] >= self.window:
                seen.popleft()
            return bool(seen) and len(seen or ()) >= self.most

    def failed(self, key: str) -> None:
        with self._lock:
            self._failed.setdefault(key, deque()).append(self._now())
            if len(self._failed) > 1000:
                since = self._now() - self.window
                self._failed = {k: v for k, v in self._failed.items() if v and v[-1] > since}


def sign_in(username: str, password: str) -> tuple[str, Account] | None:
    """A new session's token and whose it is, or None when the name or the password is wrong."""
    with outbox.connect() as conn:
        row = conn.execute(
            f"select {_FIELDS}, password from app.account where username = %s", (username.strip().lower(),)
        ).fetchone()
        right = matches(password, row["password"] if row else _NOBODY)
        if not row or not right or row["disabled"]:
            return None
        token = secrets.token_urlsafe(32)
        conn.execute("delete from app.login where expires_at < now()")
        conn.execute(
            "insert into app.login (token_hash, account_id, expires_at) "
            "values (%s, %s, now() + make_interval(hours => %s))",
            (_digest(token), row["account_id"], SIGNED_IN_HOURS),
        )
    row.pop("password")
    return token, row  # type: ignore[return-value]


def sign_out(token: str) -> None:
    with outbox.connect() as conn:
        conn.execute("delete from app.login where token_hash = %s", (_digest(token),))
    _seen.pop(_digest(token), None)


# A page asks several things at once, each with the cookie; a session is looked up again after this long.
_KEEP_S = 30.0
_seen: dict[bytes, tuple[Account | None, float]] = {}


def signed_in(token: str | None) -> Account | None:
    if not token or not ready():
        return None
    key = _digest(token)
    if (known := _seen.get(key)) and time.monotonic() - known[1] < _KEEP_S:
        return known[0]
    fields = ", ".join(f"a.{f}" for f in _FIELDS.split(", "))
    with outbox.connect() as conn:
        row: Any = conn.execute(
            f"select {fields} from app.login l join app.account a using (account_id) "
            "where l.token_hash = %s and l.expires_at > now() and not a.disabled",
            (key,),
        ).fetchone()
    if len(_seen) > 1000:
        _seen.clear()
    _seen[key] = (row, time.monotonic())
    return row  # type: ignore[no-any-return]


_anyone = False


def anyone() -> bool:
    """Whether somebody can sign in. A yes is kept: the last manager cannot be closed."""
    global _anyone
    if not _anyone:
        with outbox.connect() as conn:
            row = conn.execute("select exists (select 1 from app.account where not disabled) as there").fetchone()
        _anyone = bool(row and row["there"])
    return _anyone


def everyone() -> list[Account]:
    with outbox.connect() as conn:
        return conn.execute(f"select {_FIELDS} from app.account order by disabled, name").fetchall()  # type: ignore[return-value]


def add(username: str, name: str, role: Role, password: str) -> Account:
    try:
        with outbox.connect() as conn:
            row: Any = conn.execute(
                f"insert into app.account (username, name, role, password) values (%s, %s, %s, %s) returning {_FIELDS}",
                (username, name, role, hash_password(password)),
            ).fetchone()
    except psycopg.errors.UniqueViolation as exc:
        raise Taken from exc
    return row  # type: ignore[no-any-return]


def change(
    account_id: int,
    name: str | None = None,
    role: Role | None = None,
    disabled: bool | None = None,
    password: str | None = None,
) -> Account | None:
    """Change what is given. A new password, or closing the account, ends its sessions."""
    with outbox.connect() as conn:
        # held to the end of the transaction, so two managers cannot remove each other at once
        conn.execute("select pg_advisory_xact_lock(hashtext('app.account'))")
        row: Any = conn.execute(
            "update app.account set name = coalesce(%s, name), role = coalesce(%s, role), "
            "disabled = coalesce(%s, disabled), password = coalesce(%s, password) "
            f"where account_id = %s returning {_FIELDS}",
            (name, role, disabled, hash_password(password) if password else None, account_id),
        ).fetchone()
        if row is None:
            return None
        left = conn.execute("select 1 from app.account where role = 'manager' and not disabled limit 1").fetchone()
        if left is None:
            raise LastManager  # leaving the block with an error takes the change back
        if password or disabled:
            conn.execute("delete from app.login where account_id = %s", (account_id,))
    _seen.clear()
    return row  # type: ignore[no-any-return]


def hub_name() -> str | None:
    with outbox.connect() as conn:
        row = conn.execute("select name from app.hub").fetchone()
    return (row and row["name"]) or None


def name_hub(name: str) -> None:
    with outbox.connect() as conn:
        conn.execute(
            "insert into app.hub (name) values (%s) on conflict (only_row) do update set name = excluded.name", (name,)
        )


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m sortdesk_app.accounts")
    parser.add_argument("command", choices=["add"])
    parser.add_argument("username", help="small letters, digits, dot, dash or underscore")
    parser.add_argument("--name", required=True, help="the name shown on orders")
    parser.add_argument("--manager", action="store_true", help="may change settings and accounts")
    a = parser.parse_args()
    a.username = a.username.strip().lower()
    if not USERNAME.fullmatch(a.username):
        sys.exit("The username takes 2 to 40 small letters, digits, dots, dashes or underscores.")
    if not ready():
        sys.exit("The database has no accounts yet. Run db/init/03_accounts.sql on it first.")
    password = getpass.getpass(f"Password (at least {LEAST_PASSWORD} characters): ")
    if len(password) < LEAST_PASSWORD:
        sys.exit("Too short.")
    if password != getpass.getpass("Again: "):
        sys.exit("The two are not the same.")
    try:
        add(a.username, a.name, "manager" if a.manager else "lead", password)
    except Taken:
        sys.exit(f"There is already an account called {a.username}.")
    print(f"{a.username} can sign in.")


if __name__ == "__main__":
    main()
