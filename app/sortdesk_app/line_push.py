"""What the online demo tells the lead on LINE without being asked: trucks that newly look late, the
sorter stopping and running again, and each shift's report.

n8n does this in `make line`. Online the app itself calls check() every 20 minutes, while it is awake: a free
service sleeps and cannot wake itself. What was sent is kept in app.outbox, so a restart repeats nothing. LINE
also gets the same retry key for the same news, and drops a repeat within a day. Off until LINE_ALERT_TO names
a chat.
"""

import logging
import os
import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from functools import lru_cache

import httpx
import psycopg

from . import line, outbox
from .agent import WORTH_A_MESSAGE
from .clock import BANGKOK
from .line_webhook import LINE_API, REPLY_TIMEOUT_S
from .planner import Move
from .tools import SorterStop, TripRisk

log = logging.getLogger(__name__)

# LINE's free plan in Thailand has 300 pushed messages a month and counts a push once for every person who gets
# it, so one to a group of five is five messages (https://developers.line.biz/en/docs/messaging-api/pricing/).
# In a chat with one person, 6 alerts and 3 shift reports a day stay under it; allowance() is for the others.
A_MONTH = 300
URGENT_A_DAY = 6
REPORTS_A_DAY = 3
TRUCK_CARDS_A_DAY = 4  # the rest is kept for the sorter
URGENT_HOURS = (8, 22)  # Bangkok; a shift report goes out at any hour
TRUCK_GAP = timedelta(minutes=25)
STOPPED_FOR = timedelta(minutes=5)  # a shorter stop holds no truck up
REPORT_WITHIN = timedelta(hours=3)  # later than this the next shift is well under way
# the schedule is seldom run at night, so the report of 23:00 may wait for the morning
NIGHT_REPORT_WITHIN = timedelta(hours=8)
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


@lru_cache(maxsize=4)
def _members(to: str, token: str, day: date) -> int:
    kind = {"C": "group", "R": "room"}[to[0]]
    url = (os.environ.get("LINE_API_URL") or LINE_API).rstrip("/") + f"/v2/bot/{kind}/{to}/members/count"
    response = httpx.get(url, headers={"Authorization": f"Bearer {token}"}, timeout=REPLY_TIMEOUT_S)
    response.raise_for_status()
    return max(1, int(response.json()["count"]))


def allowance(to: str, token: str, day: date) -> tuple[int, int]:
    """(alerts, shift reports) a day that the plan allows for this chat, at least one alert. A larger
    plan (LINE_MESSAGES_A_MONTH) serves more people, not more messages."""
    people = 1
    if to[:1] in ("C", "R"):
        try:
            people = _members(to, token, day)
        except (httpx.HTTPError, KeyError, ValueError) as exc:  # asked again at the next check
            log.warning("could not count the people in the LINE chat: %s", type(exc).__name__)
    month = int(os.environ.get("LINE_MESSAGES_A_MONTH") or A_MONTH)
    each_day = min(URGENT_A_DAY + REPORTS_A_DAY, month // 31 // people)
    reports = each_day // 3
    return max(1, each_day - reports), reports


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


def _key(trip: TripRisk) -> str:
    return f"{TRUCK}{trip['trip_id']}:{trip['cutoff'].isoformat()}"


def worth_a_push(trips: list[TripRisk]) -> list[TripRisk]:
    """The trucks to tell a team about that did not ask: likely to leave WORTH_A_MESSAGE parcels or more behind.
    One that only waits for the sorter is not: the stop has its own card."""

    def lost(t: TripRisk) -> int:
        if t.get("on_time") == "full":
            return t.get("left_behind", 0)
        miss = t.get("will_miss") if t.get("on_time") == "late" else 0
        return t["waiting_sort"] if miss is None else miss

    return [t for t in line.at_risk(trips) if lost(t) >= WORTH_A_MESSAGE]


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
    within = NIGHT_REPORT_WITHIN if ended.astimezone(BANGKOK).hour == 23 else REPORT_WITHIN
    report = f"{SHIFT}{ended.isoformat()}"
    local = at.astimezone(BANGKOK)
    today = local.replace(hour=0, minute=0, second=0, microsecond=0)
    urgent_a_day, reports_a_day = allowance(to, token, today.date())
    reported = outbox.pushes([SHIFT], today)["n"]
    if at - ended <= within and reported < reports_a_day and not outbox.pushed([report]):
        tell("shift", floor.report(ended), [report])

    if not URGENT_HOURS[0] <= local.hour < URGENT_HOURS[1]:
        return sent
    left = urgent_a_day - outbox.pushes([TRUCK, STOP, BACK], today)["n"]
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
            # its card counts the trucks at risk, so they are told with it and not again in a card of their own
            risky = worth_a_push(floor.trips())
            tell("back", line.back_message(since, ended_at, at, risky, board_url), [back, *map(_key, risky)])
            return sent

    trucks = outbox.pushes([TRUCK], today)
    if left <= 0 or trucks["n"] >= TRUCK_CARDS_A_DAY or (trucks["last"] and at - trucks["last"] < TRUCK_GAP):
        return sent
    by_key = {_key(t): t for t in worth_a_push(floor.trips())}
    if by_key:
        old = outbox.pushed(list(by_key))
        if new := {k: t for k, t in by_key.items() if k not in old}:
            tell("trucks", line.alert_message(list(new.values()), at, board_url, moves=floor.moves()), list(new))
    return sent
