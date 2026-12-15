"""Which people to move so that the stages that are behind catch up.

TODO(Narinthon): PLACEHOLDER rule, one station at a time. It ignores parcels still on
their way, a stopped sorter and who is trained for what. Loading is left out because
the data has no loading speed. The plan is to replace it with CP-SAT.
"""

import math
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from typing_extensions import TypedDict

# parcels per hour and station limits from docs/assumptions.md and the simulator's stations
RATE = {"induct": 1700, "manual_sort": 500}
DOCK_RATE = 1500  # one dock takes two unloaders
MIN_HEADS = {"unload": 2, "induct": 1, "manual_sort": 1}
MAX_HEADS = {"unload": 16, "induct": 6, "manual_sort": 6}


class Move(TypedDict):
    from_role: str
    to_role: str
    people: int
    # to clear the queue at `to_role`, assuming every listed move is made
    hours_before: float | None  # None: nobody there to work it
    hours_after: float


def shift_end(at: datetime) -> datetime:
    """End of the shift running at `at`: day 07-15, evening 15-23, night 23-07 (Bangkok)."""
    local = at.astimezone(ZoneInfo("Asia/Bangkok"))
    hour = next((h for h in (7, 15, 23) if local.hour < h), 31)
    return local.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(hours=hour)


def after_moves(heads: dict[str, int], moves: list[Move]) -> dict[str, int]:
    now = dict(heads)
    for m in moves:
        now[m["from_role"]] = now.get(m["from_role"], 0) - m["people"]
        now[m["to_role"]] = now.get(m["to_role"], 0) + m["people"]
    return now


def _hours(role: str, queue: int, heads: int) -> float:
    rate = heads // 2 * DOCK_RATE if role == "unload" else heads * RATE[role]
    if queue == 0:
        return 0.0
    return queue / rate if rate else float("inf")


def _donors(
    target: str, people: int, queues: dict[str, int], heads: dict[str, int], receivers: set[str]
) -> list[str] | None:
    """One donor role per person needed, or None if not enough people can be spared."""
    left = dict(heads)
    chosen = []
    for _ in range(people):
        after = {
            r: _hours(r, queues[r], left[r] - 1)
            for r in queues
            if r != target and r not in receivers and left[r] > MIN_HEADS[r]
        }
        # a donor must still clear its own queue within the hour
        able = [r for r in after if after[r] <= 1]
        if not able:
            return None
        # on a tie, keep unloaders: losing one can close a dock
        donor = min(able, key=lambda r: (after[r], r == "unload"))
        left[donor] -= 1
        chosen.append(donor)
    return chosen


def _next_step(queues: dict[str, int], heads: dict[str, int], receivers: set[str]) -> tuple[str, list[str]] | None:
    """(target, donors) for the most delayed stage that people can be spared for."""
    hours = {r: _hours(r, queues[r], heads[r]) for r in queues}
    for target in sorted(hours, key=lambda r: hours[r], reverse=True):
        people = 2 - heads[target] % 2 if target == "unload" else 1
        if hours[target] <= 1 or heads[target] + people > MAX_HEADS[target]:
            continue
        if donors := _donors(target, people, queues, heads, receivers):
            return target, donors
    return None


def suggest_moves(queues: dict[str, int], heads: dict[str, int]) -> list[Move]:
    start = {r: heads.get(r, 0) for r in queues}
    now = dict(start)
    moved: dict[tuple[str, str], int] = {}
    # a stage that was given people never gives any away, so nobody is moved twice
    receivers: set[str] = set()
    while step := _next_step(queues, now, receivers):
        target, donors = step
        receivers.add(target)
        for donor in donors:
            now[donor] -= 1
            now[target] += 1
            moved[donor, target] = moved.get((donor, target), 0) + 1
    moves: list[Move] = []
    for (donor, target), people in moved.items():
        before = _hours(target, queues[target], start[target])
        moves.append(
            {
                "from_role": donor,
                "to_role": target,
                "people": people,
                "hours_before": None if before == float("inf") else round(before, 1),
                "hours_after": round(_hours(target, queues[target], now[target]), 1),
            }
        )
    return moves


class Behind(TypedDict):
    role: str
    hours: float | None  # None: nobody can work it
    full: bool  # every station is taken, so more people would not help


def still_behind(queues: dict[str, int], heads: dict[str, int], moves: list[Move]) -> list[Behind]:
    """Stages that still need more than an hour after the moves."""
    now = after_moves({r: heads.get(r, 0) for r in queues}, moves)
    hours = {r: _hours(r, queues[r], now[r]) for r in queues}
    return [
        # rounded up so that a late stage never reads as exactly one hour
        {"role": r, "hours": None if h == float("inf") else math.ceil(h * 10) / 10, "full": now[r] >= MAX_HEADS[r]}
        for r, h in hours.items()
        if h > 1
    ]
