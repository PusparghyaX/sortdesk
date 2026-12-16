"""How many questions may go to the model, so a public demo cannot use up the free quota.

Both limits are off unless set, which keeps `make app` and the evals as they were:

    SORTDESK_MODEL_ASKS_PER_HOUR   questions one visitor (by IP) may send to the model in an hour
    SORTDESK_MODEL_ASKS_PER_DAY    questions all visitors together may send in a Bangkok day

A question over a limit is still answered, from the fixed query, with a note that says why.
The counts live in memory, so a restart starts them again. Gemini's own daily quota stays
the last line: when it runs out the app already falls back the same way.
"""

import math
import os
import threading
import time
from collections import deque
from collections.abc import Callable
from datetime import date, datetime

from .agent import BANGKOK

HOUR = 3600.0


def _env_int(name: str) -> int | None:
    value = os.environ.get(name, "").strip()
    return int(value) if value else None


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
