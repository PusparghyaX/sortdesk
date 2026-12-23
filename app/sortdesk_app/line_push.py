"""What the online demo tells the lead on LINE without being asked: trucks that newly look late, the
sorter stopping and running again, and each shift's report.

n8n does this in `make line`. Online a schedule outside the app (.github/workflows/line-alerts.yml) calls
check() every 20 minutes, because a free service sleeps and cannot wake itself. What was sent is kept in
app.outbox, so a restart repeats nothing. LINE also gets the same retry key for the same news, and drops a
repeat within a day. Off until LINE_ALERT_TO names a chat.
"""

import logging
import os
import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta

import httpx
import psycopg

from . import line, outbox
from .clock import BANGKOK
from .line_webhook import LINE_API, REPLY_TIMEOUT_S
from .planner import Move
from .tools import SorterStop, TripRisk

log = logging.getLogger(__name__)

# LINE's free plan in Thailand has 300 pushed messages a month: 6 + 3 shift reports a day stay under it
URGENT_A_DAY = 6
TRUCK_CARDS_A_DAY = 4  # the rest is kept for the sorter
URGENT_HOURS = (8, 22)  # Bangkok; a shift report goes out at any hour
TRUCK_GAP = timedelta(minutes=25)
STOPPED_FOR = timedelta(minutes=5)  # a shorter stop holds no truck up
REPORT_WITHIN = timedelta(hours=3)  # later than this the next shift is well under way
CHECK_GAP = timedelta(minutes=5)  # anyone can call the check, so it looks at the floor at most this often

TRUCK, STOP, BACK, SHIFT = "push:truck:", "push:stop:", "push:back:", "push:shift:"


@dataclass(frozen=True)
class Reader:
    """How check() reads the floor at one moment."""

    trips: Callable[[], list[TripRisk]]
    moves: Callable[[], list[Move]]
    stop: Callable[[], SorterStop | None]
    ended_shift: Callable[[], datetime]
    report: Callable[[datetime], line.Message]


class Gate:
    """Lets one check through at a time, and none within CHECK_GAP of the last."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._last: datetime | None = None

    def opens(self, at: datetime) -> bool:
        with self._lock:
            if self._last and at - self._last < CHECK_GAP:
                return False
            self._last = at
            return True


def push(to: str, token: str, message: line.Message, keys: list[str]) -> bool:
    """Send one message. True also when LINE says it already took this one."""
    url = (os.environ.get("LINE_API_URL") or LINE_API).rstrip("/") + "/v2/bot/message/push"
    retry_key = str(uuid.uuid5(uuid.NAMESPACE_URL, " ".join([to, *sorted(keys)])))
    headers = {"Authorization": f"Bearer {token}", "X-Line-Retry-Key": retry_key}
    try:
        response = httpx.post(url, json={"to": to, "messages": [message]}, headers=headers, timeout=REPLY_TIMEOUT_S)
    except httpx.HTTPError as exc:
        log.warning("could not push to LINE: %s", type(exc).__name__)
        return False
    if response.is_success or response.status_code == 409:
        return True
    log.warning("LINE refused a push: %s %s", response.status_code, response.text[:500])
    return False


def check(at: datetime, to: str, token: str, floor: Reader, board_url: str | None) -> list[str]:
    """Send what is new at `at`. Returns the kinds of message sent."""
    sent: list[str] = []

    def tell(kind: str, message: line.Message, keys: list[str]) -> None:
        if push(to, token, message, keys):
            sent.append(kind)
            try:
                outbox.note_pushed(keys, message["altText"])
            except psycopg.Error as exc:  # the next check sends it again and LINE drops the repeat
                log.warning("could not record a LINE push: %s", type(exc).__name__)

    ended = floor.ended_shift()
    report = f"{SHIFT}{ended.isoformat()}"
    if at - ended <= REPORT_WITHIN and not outbox.pushed([report]):
        tell("shift", floor.report(ended), [report])

    local = at.astimezone(BANGKOK)
    if not URGENT_HOURS[0] <= local.hour < URGENT_HOURS[1]:
        return sent
    today = local.replace(hour=0, minute=0, second=0, microsecond=0)
    left = URGENT_A_DAY - outbox.pushes([TRUCK, STOP, BACK], today)["n"]
    if left <= 0:
        return sent

    if stop := floor.stop():
        since, ended_at = stop["start"], stop["ended"]
        down, back = f"{STOP}{since.isoformat()}", f"{BACK}{since.isoformat()}"
        told = outbox.pushed([down, back])
        if ended_at is None:
            if at - since >= STOPPED_FOR and down not in told:
                waiting = sum(1 for t in floor.trips() if t["waiting_sort"])
                tell("stop", line.stop_message(since, at, waiting, board_url), [down])
            return sent  # every truck waits for the same thing, and that has been said
        if down in told and back not in told:
            risky = len(line.at_risk(floor.trips()))
            tell("back", line.back_message(since, ended_at, at, risky, board_url), [back])
            left -= 1

    trucks = outbox.pushes([TRUCK], today)
    if left <= 0 or trucks["n"] >= TRUCK_CARDS_A_DAY or (trucks["last"] and at - trucks["last"] < TRUCK_GAP):
        return sent
    by_key = {f"{TRUCK}{t['trip_id']}:{t['cutoff'].isoformat()}": t for t in line.at_risk(floor.trips())}
    if by_key:
        old = outbox.pushed(list(by_key))
        if new := {k: t for k, t in by_key.items() if k not in old}:
            tell("trucks", line.alert_message(list(new.values()), at, board_url, moves=floor.moves()), list(new))
    return sent
