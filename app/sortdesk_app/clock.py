"""What time it is on the floor. The page, the assistant, LINE and the shift summary all ask here.

SORTDESK_CLOCK decides it:

    real                               the real Bangkok time, for a hub whose scans arrive as they happen
    2026-11-04T07:00/2026-11-18T07:00  the real Bangkok time over recorded days: the stretch between the two
                                       plays at real speed and starts again when it ends (the online demo)
    2026-12-13T20:40                   a fixed moment, for tests and the recorded scene. Also when unset

Only the database holds recorded times. A connection opened for a moment (db.connect) moves every time it
sends back by shift(), and every time it reads forward by the same, so all other code sees real dates. The
stretch is a whole number of weeks: a recorded Monday is played on a Monday, at the same time of day.
"""

import os
from datetime import datetime, timedelta
from functools import lru_cache
from typing import NamedTuple
from zoneinfo import ZoneInfo

from typing_extensions import TypedDict

BANGKOK = ZoneInfo("Asia/Bangkok")
SCENE = "2026-12-13T20:40"  # the evening the 12.12 sale reaches the hub
WEEK = timedelta(days=7)
LOOK_BACK = WEEK  # how far the page may look back while the clock runs
JUST_AFTER = timedelta(hours=3)  # a fixed moment this long after the last arrival is still in the data
DECIDE_WITHIN = timedelta(minutes=15)  # a plan for an earlier moment than this is history, not a plan


class Setting(NamedTuple):
    fixed: datetime | None
    loop: tuple[datetime, datetime] | None


class Clock(TypedDict):
    now: datetime
    live: bool
    first: datetime
    last: datetime


@lru_cache(maxsize=8)
def _parse(value: str) -> Setting:
    if value == "real":
        return Setting(None, None)
    parts = [bangkok(datetime.fromisoformat(part)) for part in (value or SCENE).split("/")]
    if len(parts) == 1:
        return Setting(parts[0], None)
    start, end = parts
    if end <= start or (end - start) % WEEK:
        raise ValueError("SORTDESK_CLOCK: the stretch to play must be a whole number of weeks")
    return Setting(None, (start, end))


def _setting() -> Setting:
    return _parse(os.environ.get("SORTDESK_CLOCK", "").strip())


def bangkok(ts: datetime) -> datetime:
    """`ts` in Bangkok; a time without an offset is taken as Bangkok's."""
    return ts.replace(tzinfo=BANGKOK) if ts.tzinfo is None else ts.astimezone(BANGKOK)


def live() -> bool:
    """Whether the clock runs. If not, the page starts at a fixed moment and may go anywhere in the data."""
    return _setting().fixed is None


def real() -> bool:
    """Whether scans arrive as they happen, so that none for a while means something is broken."""
    return _setting() == Setting(None, None)


def now() -> datetime:
    return _setting().fixed or datetime.now(BANGKOK).replace(microsecond=0)


def moment(as_of: datetime) -> datetime:
    """The moment to answer for when `as_of` is asked for; Bangkok time if it has no offset.

    While the clock runs that is never later than now, and a whole minute, so that everyone looking at the
    same minute sees the same floor.
    """
    at = bangkok(as_of)
    return min(at, now()).replace(second=0, microsecond=0) if live() else at


def too_old_to_decide(as_of: datetime) -> bool:
    return live() and now() - as_of > DECIDE_WITHIN


def shift(as_of: datetime) -> timedelta:
    """How much later `as_of` is than the recorded moment that stands for it.

    The moment the stretch starts again still belongs to the one that ends: a shift ends then, and what it
    left behind has to stay what it was a minute before.
    """
    loop = _setting().loop
    if loop is None:
        return timedelta(0)
    start, end = loop
    return -((end - as_of) // (end - start)) * (end - start)


def reading(first: datetime, last: datetime) -> Clock:
    """What the page needs to run its own clock. `first` and `last` are the range of the data."""
    at = now()
    if not live():
        if os.environ.get("SORTDESK_CLOCK", "").strip():
            # somebody chose this moment, so the page opens there whatever the data holds
            first, last = min(first, at), max(last, at)
        # an export ends with some scan, and the last truck to arrive came a while before that
        elif last < at <= last + JUST_AFTER:
            last = at
        return {"now": at, "live": False, "first": first, "last": last}
    return {"now": at, "live": True, "first": at - LOOK_BACK, "last": at}
