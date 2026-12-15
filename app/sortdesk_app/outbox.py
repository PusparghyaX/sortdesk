"""Approved outgoing messages. Uses its own role: the agent's role cannot write.

Nothing is delivered to LINE yet. TODO: a sender (n8n -> LINE) that picks up rows
with `sent_at is null`. It must only ever send what is in this table.
"""

import os
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from typing_extensions import TypedDict

from .planner import Move

DEFAULT_DSN = "postgresql://outbox_writer:outbox_writer@localhost:5432/sortdesk"


def _connect() -> psycopg.Connection[dict[str, Any]]:
    return psycopg.Connection.connect(os.environ.get("OUTBOX_DSN", DEFAULT_DSN), row_factory=dict_row)


class Effect(TypedDict):
    """What a confirmed staff move changes on the floor."""

    moves: list[Move]
    since: str
    until: str
    seen: int  # confirmed moves of that shift that the suggestion had counted


class Stale(Exception):
    """Another move of the same shift was confirmed after this one was suggested."""


def add(thread_id: str, message: str, effect: Effect | None = None, channel: str = "line") -> int:
    """Queue one message. Queuing the same approval twice keeps the first row."""
    with _connect() as conn:
        if effect:
            # held to the end of the transaction, so two confirmations cannot both pass the count
            conn.execute("select pg_advisory_xact_lock(hashtext('app.outbox.moves'))")
        row = conn.execute("select outbox_id from app.outbox where thread_id = %s", (thread_id,)).fetchone()
        if row:
            return int(row["outbox_id"])
        moves, since, until = None, None, None
        if effect:
            moves, since, until = Jsonb(effect["moves"]), effect["since"], effect["until"]
            count = conn.execute("select count(*) as n from app.outbox where moves_until = %s", (until,)).fetchone()
            assert count is not None
            if count["n"] != effect["seen"]:
                raise Stale
        row = conn.execute(
            "insert into app.outbox (thread_id, channel, message, moves, moves_from, moves_until) "
            "values (%s, %s, %s, %s, %s, %s) returning outbox_id",
            (thread_id, channel, message, moves, since, until),
        ).fetchone()
        assert row is not None
        return int(row["outbox_id"])


def recent(limit: int = 10) -> list[dict[str, Any]]:
    with _connect() as conn:
        return conn.execute(
            "select outbox_id, channel, message, approved_at, sent_at from app.outbox order by outbox_id desc limit %s",
            (limit,),
        ).fetchall()
