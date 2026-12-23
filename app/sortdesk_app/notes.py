"""What the lead of one shift writes for the next, kept for the hub: one note a shift, and who has read it.

Only at a hub whose people sign in. On the open demo a note stays in the visitor's own browser.
"""

from datetime import datetime
from typing import Any

from typing_extensions import TypedDict

from . import outbox

_FIELDS = "shift_end, note, written_by, written_at, read_by, read_at"


class Note(TypedDict):
    shift_end: datetime
    note: str
    written_by: str
    written_at: datetime
    read_by: str | None
    read_at: datetime | None


class Changed(Exception):
    """Somebody else has written since the page last read the note."""

    def __init__(self, now: Note | None) -> None:
        self.now = now


def read(shift_end: datetime) -> Note | None:
    with outbox.connect() as conn:
        row: Any = conn.execute(
            f"select {_FIELDS} from app.handover_note where shift_end = %s", (shift_end,)
        ).fetchone()
    return row  # type: ignore[no-any-return]


def write(shift_end: datetime, note: str, by: str, seen: datetime | None) -> Note:
    """Keep `note`. `seen` is when the note the lead had on screen was written, None if there was none."""
    with outbox.connect() as conn:
        row: Any = conn.execute(
            "insert into app.handover_note as n (shift_end, note, written_by) values (%(end)s, %(note)s, %(by)s) "
            "on conflict (shift_end) do update set note = excluded.note, written_by = excluded.written_by, "
            "written_at = clock_timestamp(), read_by = null, read_at = null "
            f"where n.written_at = %(seen)s returning {_FIELDS}",
            {"end": shift_end, "note": note, "by": by, "seen": seen},
        ).fetchone()
    if row is None:
        raise Changed(read(shift_end))
    return row  # type: ignore[no-any-return]


def acknowledge(shift_end: datetime, by: str, seen: datetime) -> Note | None:
    """The next lead has read the note as it was written at `seen`. The first to say so stays."""
    with outbox.connect() as conn:
        conn.execute(
            "update app.handover_note set read_by = %s, read_at = now() "
            "where shift_end = %s and written_at = %s and read_by is null",
            (by, shift_end, seen),
        )
    return read(shift_end)
