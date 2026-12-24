"""What one visitor may use of a public demo: questions to the model, so nobody uses up the free quota,
and requests, so nobody keeps the small server busy alone.

All limits are off unless set, which keeps `make app` and the evals as they were:

    SORTDESK_MODEL_ASKS_PER_HOUR   questions one visitor (by IP) may send to the model in an hour
    SORTDESK_MODEL_ASKS_PER_DAY    questions all visitors together may send in a Bangkok day
    SORTDESK_REQUESTS_PER_MINUTE   requests one visitor (by IP) may make to the API in a minute

A question over a limit is still answered, from the fixed query, with a note that says why.
The counts live in memory, so a restart starts them again. Gemini's own daily quota stays
the last line: when it runs out the app already falls back the same way.
"""

import logging
import math
import os
import threading
import time
from collections import deque
from collections.abc import Callable
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import Request

from .agent import BANGKOK

HOUR = 3600.0
# Google counts a day's requests from midnight Pacific time (https://ai.google.dev/gemini-api/docs/rate-limits)
GEMINI_DAY = ZoneInfo("America/Los_Angeles")
log = logging.getLogger(__name__)


def next_day(zone: ZoneInfo, now: datetime | None = None) -> datetime:
    """The next midnight in `zone`, when a count kept by its days starts again."""
    here = (now or datetime.now(zone)).astimezone(zone)
    return datetime.combine(here.date() + timedelta(days=1), datetime.min.time(), zone)


def _env_int(name: str) -> int | None:
    value = os.environ.get(name, "").strip()
    return int(value) if value else None


def visitor_of(request: Request) -> str:
    """The visitor's IP address, which the limits count by.

    Behind a proxy the connection comes from the proxy, so SORTDESK_CLIENT_IP_HEADER names the header the
    proxy puts the address in. It must be one the proxy sets itself, such as Cloudflare's CF-Connecting-IP.
    X-Forwarded-For will not do: proxies add to it, so its first entry is whatever the visitor sent, and a
    new value there on every call would be a new visitor every time.
    """
    peer = request.client.host if request.client else "unknown"
    header = os.environ.get("SORTDESK_CLIENT_IP_HEADER", "").strip()
    if not header:
        return peer
    sent = request.headers.get(header, "").strip()
    if not sent:
        log.warning("no %s header, so this request counts against the proxy's own address", header)
    return sent or peer


class RequestLimit:
    """At most `per_minute` requests per visitor in each clock minute."""

    def __init__(self, per_minute: int | None = None, clock: Callable[[], float] = time.monotonic) -> None:
        self.per_minute, self._clock = per_minute, clock
        self._lock = threading.Lock()
        self._minute = -1
        self._counts: dict[str, int] = {}  # only this minute's visitors, so it cannot grow for long

    @classmethod
    def from_env(cls) -> "RequestLimit":
        return cls(_env_int("SORTDESK_REQUESTS_PER_MINUTE"))

    def allows(self, visitor: str) -> bool:
        if self.per_minute is None:
            return True
        with self._lock:
            minute = int(self._clock() // 60)
            if minute != self._minute:
                self._minute, self._counts = minute, {}
            self._counts[visitor] = self._counts.get(visitor, 0) + 1
            return self._counts[visitor] <= self.per_minute


class ModelLimits:
    def __init__(
        self,
        per_hour: int | None = None,
        per_day: int | None = None,
        clock: Callable[[], float] = time.monotonic,
        today: Callable[[], date] = lambda: datetime.now(BANGKOK).date(),
    ) -> None:
        self.per_hour, self.per_day = per_hour, per_day
        self._clock, self._today = clock, today
        self._lock = threading.Lock()
        self._recent: dict[str, deque[float]] = {}
        self._day: date | None = None
        self._day_count = 0

    @classmethod
    def from_env(cls) -> "ModelLimits":
        return cls(_env_int("SORTDESK_MODEL_ASKS_PER_HOUR"), _env_int("SORTDESK_MODEL_ASKS_PER_DAY"))

    def take(self, visitor: str) -> str | None:
        """Count one question for `visitor`. None if it may go to the model, else which limit it hit."""
        with self._lock:
            now, today = self._clock(), self._today()
            if today != self._day:
                self._day, self._day_count = today, 0
            if self.per_day is not None and self._day_count >= self.per_day:
                return "day"
            if self.per_hour is not None:
                seen = self._recent.setdefault(visitor, deque())
                while seen and now - seen[0] >= HOUR:
                    seen.popleft()
                if len(seen) >= self.per_hour:
                    return "hour"
                seen.append(now)
                # forget visitors whose last question is over an hour old, so the dict stays small
                if len(self._recent) > 1000:
                    self._recent = {k: v for k, v in self._recent.items() if v and now - v[-1] < HOUR}
            self._day_count += 1
            return None

    def wait_minutes(self, visitor: str) -> int:
        """Minutes until `visitor` may ask the model again under the hourly limit."""
        with self._lock:
            seen = self._recent.get(visitor)
            if not seen:
                return 0
            return max(1, math.ceil((HOUR - (self._clock() - seen[0])) / 60))
