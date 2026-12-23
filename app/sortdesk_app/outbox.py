"""Approved outgoing messages. Uses its own role: the agent's role cannot write.

n8n delivers them (integrations/n8n, "sortdesk · LINE confirmed messages"): it asks for unsent(),
pushes each to LINE and reports back with mark_sent(). It can only send what is in this table.
"""

import os
import uuid
from datetime import datetime, timedelta
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from typing_extensions import TypedDict

from . import clock, db
from .planner import Move

PUSHED = "line_push"  # the channel of the rows that only record what line_push.py sent
PUSHED_KEEP_DAYS = 2
DEFAULT_DSN = "postgresql://outbox_writer:outbox_writer@localhost:5432/sortdesk"


def keep_minutes() -> int | None:
    """On the public demo, how long a confirmed message (and the move in it) lasts before it is
    removed, so one visitor's confirmations do not change the floor for the next. Unset locally."""
    value = os.environ.get("SORTDESK_OUTBOX_KEEP_MINUTES", "").strip()
    return int(value) if value else None


def connect() -> psycopg.Connection[dict[str, Any]]:
    return psycopg.Connection.connect(db.with_database(os.environ.get("OUTBOX_DSN", DEFAULT_DSN)), row_factory=dict_row)


def _prune(conn: psycopg.Connection[dict[str, Any]]) -> int:
    keep = keep_minutes()
    if keep is None:
        return 0
    # needs delete on app.outbox, which only the demo database grants (deploy/setup-roles.sql)
    cur = conn.execute(
        "delete from app.outbox where approved_at < now() - "
        "case when channel = %s then make_interval(days => %s) else make_interval(mins => %s) end",
        (PUSHED, PUSHED_KEEP_DAYS, keep),
    )
    return cur.rowcount


def confirmed_left() -> bool:
    """Whether a confirmed message is still waiting to be pruned."""
    with connect() as conn:
        return conn.execute("select 1 from app.outbox where channel <> %s limit 1", (PUSHED,)).fetchone() is not None


def prune() -> int:
    """Remove the messages older than keep_minutes(). Does nothing when it is not set."""
    if keep_minutes() is None:
        return 0
    with connect() as conn:
        return _prune(conn)


class Effect(TypedDict):
    """What a confirmed staff move changes on the floor."""

    moves: list[Move]
    since: str
    until: str
    seen: int  # confirmed moves of that shift that the suggestion had counted


class Given(TypedDict):
    """An order or a staffing plan as it was confirmed: what outcome.py needs to replay it."""

    order: dict[str, Any] | None  # kind, trip_id, minutes, at
    moves: dict[str, Any] | None  # moves, heads, queues, at


class Stale(Exception):
    """Another move of the same shift was confirmed after this one was suggested."""


def add(
    thread_id: str,
    message: str,
    effect: Effect | None = None,
    channel: str = "line",
    by: str | None = None,
    given: Given | None = None,
) -> int:
    """Queue one message. Queuing the same approval twice keeps the first row.

    `by` is the name of whoever confirmed it and `given` the order itself, for a database with accounts."""
    with connect() as conn:
        if effect:
            # held to the end of the transaction, so two confirmations cannot both pass the count
            conn.execute("select pg_advisory_xact_lock(hashtext('app.outbox.moves'))")
        _prune(conn)
        row = conn.execute("select outbox_id from app.outbox where thread_id = %s", (thread_id,)).fetchone()
        if row:
            return int(row["outbox_id"])
        moves, since, until = None, None, None
        if effect:
            moves, since, until = Jsonb(effect["moves"]), effect["since"], effect["until"]
            shift = "from app.outbox where moves_until = %s"
            starts_over = keep_minutes() is not None and not clock.live()
            if starts_over:
                # with a fixed clock every visitor of the demo starts the same evening over: what was decided for
                # a later moment gives way to this decision, or the same people would be moved twice
                shift += " and moves_from <= %s"
                args: tuple[str, ...] = (until, since)
            else:
                args = (until,)
            count = conn.execute(f"select count(*) as n {shift}", args).fetchone()
            assert count is not None
            if count["n"] != effect["seen"]:
                raise Stale
            if starts_over:
                conn.execute("delete from app.outbox where moves_until = %s and moves_from > %s", (until, since))
        columns = ["thread_id", "channel", "message", "moves", "moves_from", "moves_until"]
        values = [thread_id, channel, message, moves, since, until]
        if by or given:
            columns, values = [*columns, "ordered_by", "given"], [*values, by, Jsonb(given) if given else None]
        row = conn.execute(
            f"insert into app.outbox ({', '.join(columns)}) values ({', '.join(['%s'] * len(values))}) "
            "returning outbox_id",
            values,
        ).fetchone()
        assert row is not None
        return int(row["outbox_id"])


# LINE drops a push whose X-Line-Retry-Key it accepted in the last 24 hours. Offering a message for
# less than that means it reaches the chat once, even when n8n stops between sending and mark_sent().
SEND_WITHIN_HOURS = 12


class Unsent(TypedDict):
    outbox_id: int
    message: str
    approved_at: datetime
    retry_key: str  # the same for this message every time


def unsent(limit: int = 5) -> list[Unsent]:
    """Confirmed messages LINE has not had yet, oldest first. Older than SEND_WITHIN_HOURS is too late to send."""
    with connect() as conn:
        rows = conn.execute(
            "select outbox_id, thread_id, message, approved_at from app.outbox "
            "where channel = 'line' and sent_at is null and approved_at > now() - make_interval(hours => %s) "
            "order by outbox_id limit %s",
            (SEND_WITHIN_HOURS, limit),
        ).fetchall()
    return [
        {
            "outbox_id": r["outbox_id"],
            "message": r["message"],
            "approved_at": r["approved_at"],
            "retry_key": str(uuid.uuid5(uuid.NAMESPACE_URL, f"sortdesk:{r['thread_id']}")),
        }
        for r in rows
    ]


def mark_sent(outbox_id: int) -> bool:
    """Record that LINE has the message. False when it was recorded before or is not there."""
    with connect() as conn:
        cur = conn.execute(
            "update app.outbox set sent_at = now() where outbox_id = %s and sent_at is null", (outbox_id,)
        )
        return cur.rowcount == 1


def given(as_of: datetime, hours: int = 12) -> list[Given]:
    """The orders confirmed for a moment up to `as_of`, oldest first. Older ones no longer matter to a truck here."""
    with connect() as conn:
        rows = conn.execute(
            "select given from ("
            "  select outbox_id, given, "
            "    (coalesce(given -> 'order', 'null') ->> 'at')::timestamptz as ordered, "
            "    (coalesce(given -> 'moves', 'null') ->> 'at')::timestamptz as moved "
            "  from app.outbox where given is not null"
            ") g where coalesce(ordered, moved) between %s and %s order by outbox_id",
            (as_of - timedelta(hours=hours), as_of),
        ).fetchall()
    return [r["given"] for r in rows]


def recent(limit: int = 10) -> list[dict[str, Any]]:
    keep = keep_minutes()
    with connect() as conn:
        return conn.execute(
            "select outbox_id, channel, message, approved_at, sent_at, to_jsonb(o) ->> 'ordered_by' as ordered_by "
            "from app.outbox o "
            "where channel <> %s and (%s::int is null or approved_at >= now() - make_interval(mins => %s::int)) "
            "order by outbox_id desc limit %s",
            (PUSHED, keep, keep, limit),
        ).fetchall()


class Pushes(TypedDict):
    n: int
    last: datetime | None


def pushed(keys: list[str]) -> set[str]:
    """Which of these pieces of news LINE has had."""
    with connect() as conn:
        rows = conn.execute(
            "select thread_id from app.outbox where channel = %s and thread_id = any(%s)", (PUSHED, keys)
        ).fetchall()
    return {r["thread_id"] for r in rows}


def note_pushed(keys: list[str], text: str) -> None:
    """Record one message LINE took. It may carry several pieces of news; they share its time."""
    with connect() as conn:
        for key in keys:
            conn.execute(
                "insert into app.outbox (thread_id, channel, message, sent_at) values (%s, %s, %s, now()) "
                "on conflict (thread_id) do nothing",
                (key, PUSHED, text),
            )


def pushes(kinds: list[str], since: datetime) -> Pushes:
    """How many messages about these kinds of news went out since then, and when the last did."""
    with connect() as conn:
        row = conn.execute(
            "select count(distinct sent_at)::int as n, max(sent_at) as last from app.outbox "
            "where channel = %s and sent_at >= %s and thread_id like any(%s)",
            (PUSHED, since, [f"{k}%" for k in kinds]),
        ).fetchone()
    assert row is not None
    return {"n": row["n"], "last": row["last"]}
