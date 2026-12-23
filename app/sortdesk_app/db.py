"""Connections for the app. The app only ever uses the read-only agent role."""

import os
from datetime import datetime, timedelta
from functools import lru_cache
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.datetime import DatetimeDumper, TimestamptzLoader

from . import clock

DEFAULT_DSN = "postgresql://agent_ro:agent_ro@localhost:5432/sortdesk"


def with_database(dsn: str) -> str:
    """The DSN, on the database SORTDESK_DATABASE names if it is set. The roles and passwords are the
    server's, so the demo can move to another data set without anyone touching a secret."""
    name = os.environ.get("SORTDESK_DATABASE", "").strip()
    return psycopg.conninfo.make_conninfo(dsn, dbname=name) if name else dsn


def agent_dsn() -> str:
    return with_database(os.environ.get("AGENT_DSN", DEFAULT_DSN))


@lru_cache(maxsize=16)
def _moved_by(by: timedelta) -> tuple[type[DatetimeDumper], type[TimestamptzLoader]]:
    class Sent(DatetimeDumper):
        def dump(self, obj: datetime) -> Any:
            return super().dump(obj - by)

    class Read(TimestamptzLoader):
        def load(self, data: Any) -> datetime:
            return super().load(data) + by

    return Sent, Read


def connect(as_of: datetime | None = None) -> psycopg.Connection[dict[str, Any]]:
    """A connection to read the floor at `as_of`. When recorded days are played at the real time, the times
    sent and read are moved between the two (see clock.py), so the caller only meets real ones."""
    conn = psycopg.Connection.connect(agent_dsn(), row_factory=dict_row)
    by = clock.shift(as_of) if as_of else timedelta(0)
    if by:
        sent, read = _moved_by(by)
        conn.adapters.register_dumper(datetime, sent)
        conn.adapters.register_loader("timestamptz", read)
    return conn
