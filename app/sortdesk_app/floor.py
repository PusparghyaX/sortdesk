"""When each parcel in the hub will be sorted, if nobody does anything: a small look ahead over the floor.

Parcels go the way they go in the hub. An inbound truck takes one dock and two unloaders until it is empty;
the others wait in the order they came. What comes off goes to the belt, large parcels to manual sort, and
both work first in, first out at the speed of the people there. When the shift changes, the planned people of
the next one take over. Everything is a straight line between a few turning points, so there is no step size
and the answer takes no time to work out. No database here: tools.look_ahead reads what this needs.
"""

from bisect import bisect_right
from collections.abc import Iterable
from datetime import datetime, timedelta
from typing import NamedTuple

FAR = 24 * 60.0  # minutes; what is not sorted by then has no time
BELT_MIN = 2.0  # from the induct station to the chute, the walk from the dock included
HAND_MIN = 0.5  # from the dock to being sorted by hand


class Truck(NamedTuple):
    """An inbound truck with parcels on board. Times are minutes from the moment looked ahead from."""

    trip_id: int
    arrived: float
    machine: int  # parcels still on board for the belt
    large: int  # and for manual sort
    started: bool


class Pile(NamedTuple):
    """Parcels waiting at one stage that came to it between two times, evenly."""

    since: float
    until: float
    n: int


class Shift(NamedTuple):
    """Who works from `start` on: docks that unload, and parcels a minute."""

    start: float
    docks: int
    dock_rate: float
    belt: float
    by_hand: float


class Line:
    """One first in, first out queue: what comes to it, and what gets through at a speed that may change."""

    def __init__(self, came: Iterable[Pile], speeds: list[tuple[float, float]]) -> None:
        piles = [p for p in came if p.n > 0]
        turns = sorted({0.0, *(t for p in piles for t in (p.since, p.until)), *(s for s, _ in speeds if s > 0)})
        self._t: list[float] = []  # turning points
        self._came: list[float] = []  # parcels come in by then
        self._through: list[float] = []  # and gone through; 0 up to now, what went before is not counted
        came_in = through = 0.0
        for a, b in zip(turns, [*turns[1:], FAR], strict=True):
            came_in += sum(p.n for p in piles if p.since == p.until == a)  # all at once
            self._add(a, came_in, through)
            coming = (p for p in piles if p.since <= a and p.until >= b and p.until > p.since)
            inflow = sum(p.n / (p.until - p.since) for p in coming)
            if a >= 0 and b > a:
                speed = next((v for s, v in reversed(speeds) if s <= a), 0.0)
                waiting = came_in - through
                if waiting > 1e-6 and speed > inflow and (empty := waiting / (speed - inflow)) < b - a:
                    self._add(a + empty, came_in + inflow * empty, through + speed * empty)
                    through = came_in + inflow * (b - a)
                elif waiting > 1e-6:
                    through += min(speed, inflow + waiting / (b - a)) * (b - a)
                else:
                    through += min(speed, inflow) * (b - a)
            came_in += inflow * (b - a)
        self._add(FAR, came_in, through)

    def _add(self, t: float, came: float, through: float) -> None:
        self._t.append(t)
        self._came.append(came)
        self._through.append(through)

    def through(self, t: float) -> float:
        """Parcels that have gone through by `t`."""
        return _between(self._t, self._through, min(t, FAR)) if t > 0 else 0.0

    def reaches(self, t: float) -> float:
        """The parcels that came to this queue up to the time given back are through at `t`."""
        if t < 0:
            return float("-inf")
        through = _between(self._t, self._through, min(t, FAR))
        # the whole queue is through: whatever comes up to `t` goes straight on
        if through >= _between(self._t, self._came, min(t, FAR)) - 1e-6:
            return t
        return _first(self._came, self._t, through)

    def done(self, came_at: float) -> float | None:
        """When a parcel that comes to the queue at `came_at` is through."""
        at = _first(self._through, self._t, _between(self._t, self._came, came_at) - 1e-6)
        return None if at >= FAR else max(at, came_at)


def _between(xs: list[float], ys: list[float], x: float) -> float:
    i = bisect_right(xs, x)
    if i == 0:
        return ys[0]
    if i == len(xs):
        return ys[-1]
    a, b = xs[i - 1], xs[i]
    return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - a) / (b - a)


def _first(ups: list[float], ts: list[float], goal: float) -> float:
    """The first time a line that never falls reaches `goal`."""
    for i, up in enumerate(ups):
        if up >= goal:
            if i == 0 or up <= ups[i - 1]:
                return ts[i]
            return ts[i - 1] + (ts[i] - ts[i - 1]) * (goal - ups[i - 1]) / (up - ups[i - 1])
    return FAR


def unload(trucks: list[Truck], shifts: list[Shift]) -> dict[int, tuple[float, float]]:
    """From when to when each truck is unloaded; a truck nobody gets to is left out.

    A truck being unloaded keeps its dock over a shift change, even when the next shift opens fewer.
    """

    def at(t: float) -> Shift:
        return next((s for s in reversed(shifts) if s.start <= t), shifts[0])

    spans: dict[int, tuple[float, float]] = {}
    now = 0.0
    for t in (t for t in trucks if t.started):
        rate = at(0).dock_rate
        if rate > 0:
            spans[t.trip_id] = (0.0, (t.machine + t.large) / rate)
    ends = [end for _, end in spans.values()]
    for t in sorted((t for t in trucks if not t.started), key=lambda t: t.arrived):
        now = max(now, t.arrived)
        while (shift := at(now)).docks <= sum(e > now for e in ends) or shift.dock_rate <= 0:
            later = [e for e in ends if e > now] + [s.start for s in shifts if s.start > now]
            if not later:
                return spans
            now = min(later)
        spans[t.trip_id] = (now, now + (t.machine + t.large) / shift.dock_rate)
        ends.append(spans[t.trip_id][1])
    return spans


class Some(NamedTuple):
    """Some of one outbound truck's parcels: where they are now, and how many."""

    trip_id: int  # the truck they are promised to
    hub_id: int
    stage: str  # unload, unload_large, induct, manual_sort or belt
    inbound: int
    n: int


class Floor:
    """Everything in the hub that is not sorted, and when it will be."""

    def __init__(
        self,
        at: datetime,
        trucks: list[Truck],
        piles: dict[tuple[str, int], Pile],  # by stage (induct, manual_sort) and inbound truck
        some: list[Some],
        shifts: list[Shift],
    ) -> None:
        self.at, self.trucks, self.piles, self.some, self.shifts = at, trucks, piles, some, shifts
        self._trip: dict[int, list[Some]] = {}
        self._hub: dict[int, list[Some]] = {}
        for s in some:
            self._trip.setdefault(s.trip_id, []).append(s)
            self._hub.setdefault(s.hub_id, []).append(s)
        self._upto: dict[tuple[bool, float], float] = {}
        self._off = unload(trucks, shifts)
        machine = [p for (stage, _), p in piles.items() if stage == "induct"]
        large = [p for (stage, _), p in piles.items() if stage == "manual_sort"]
        for t in trucks:
            if span := self._off.get(t.trip_id):
                machine.append(Pile(*span, t.machine))
                large.append(Pile(*span, t.large))
        self._on_belt = sum(s.n for s in some if s.stage == "belt")
        self._belt = Line(machine, [(s.start, s.belt) for s in shifts])
        self._hand = Line(large, [(s.start, s.by_hand) for s in shifts])

    def _minutes(self, until: datetime) -> float:
        return (until - self.at) / timedelta(minutes=1)

    def share(self, some: Some, until: datetime) -> float:
        """The share of these parcels that is sorted by `until`."""
        t = self._minutes(until)
        if some.stage == "belt":
            return min(1.0, max(0.0, t / BELT_MIN))
        by_hand = some.stage in ("manual_sort", "unload_large")
        line, takes = (self._hand, HAND_MIN) if by_hand else (self._belt, BELT_MIN)
        if (span := self._span(some)) is None:
            return 0.0
        a, b = span
        if (upto := self._upto.get((by_hand, t))) is None:
            upto = self._upto[by_hand, t] = line.reaches(t - takes)
        return min(1.0, max(0.0, (upto - a) / (b - a))) if b > a else float(upto >= a)

    def _span(self, some: Some) -> tuple[float, float] | None:
        """When these parcels come, or came, to the queue they are sorted from."""
        if some.stage.startswith("unload"):
            return self._off.get(some.inbound)
        pile = self.piles[some.stage, some.inbound]
        return pile.since, pile.until

    def missed(self, trip_id: int, cutoff: datetime) -> int:
        """Of the parcels promised to a truck that are here, those not sorted by `cutoff`."""
        return round(sum(s.n * (1 - self.share(s, cutoff)) for s in self._trip.get(trip_id, [])))

    def coming(self, hub_id: int, until: datetime) -> int:
        """Parcels for a destination, not sorted now, that are sorted by `until`."""
        return round(sum(s.n * self.share(s, until) for s in self._hub.get(hub_id, [])))

    def finish(self, trip_id: int) -> datetime | None:
        """When the last parcel promised to a truck should be sorted. None: there is none, or nobody to do it."""
        last = 0.0
        for s in self._trip.get(trip_id, []):
            if s.stage == "belt":
                last = max(last, BELT_MIN)
                continue
            if (span := self._span(s)) is None:
                return None
            by_hand = s.stage in ("manual_sort", "unload_large")
            # its parcels lie anywhere in the pile, so the last of n is on average n/(n+1) of the way
            came = span[0] + (span[1] - span[0]) * s.n / (s.n + 1)
            if (done := (self._hand if by_hand else self._belt).done(came)) is None:
                return None
            last = max(last, done + (HAND_MIN if by_hand else BELT_MIN))
        return self.at + timedelta(minutes=last) if trip_id in self._trip else None

    def sorted_in(self, minutes: float) -> float:
        """Parcels sorted in the next `minutes`, of what is here and what comes in until then."""
        if minutes <= 0:
            return 0.0
        belt = self._on_belt * min(1.0, minutes / BELT_MIN)
        return belt + self._belt.through(minutes - BELT_MIN) + self._hand.through(minutes - HAND_MIN)

    def pace(self) -> float:
        """Parcels sorted a minute while there is work: the best of the next hour, so an idle line is not slow."""
        return max(self.sorted_in(t) / t for t in (5, 15, 30, 60))

    def with_orders(
        self, cutoffs: dict[int, datetime], more: dict[int, float], first: dict[int, float]
    ) -> dict[int, int]:
        """What misses each truck when the lead has ordered something. The parcels that get sorted by a cut-off are
        the same ones, only more or fewer of them:

        `more`: parcels the people moved add by each truck's cut-off.
        `first`: trucks whose parcels off the inbound trucks go ahead of the others, and the parcels the line has
        already sorted since that was ordered.
        """
        here_now = ("induct", "manual_sort")
        ahead = {t: sum(s.n for s in self._trip.get(t, []) if s.stage in here_now) for t in first}
        missed = {}
        for trip, cutoff in cutoffs.items():
            sorted_ = self.sorted_in(self._minutes(cutoff)) + more.get(trip, 0.0)
            gone = 0.0  # parcels of the trucks sorted first that take the place of others by then
            for t, n in ahead.items():
                rows = [s for s in self._trip.get(t, []) if s.stage in here_now]
                here = min(1.0, (sorted_ + first[t]) / n) if n else 1.0
                if t == trip:
                    missed[trip] = sum(s.n * (1 - max(here, self.share(s, cutoff))) for s in rows)
                gone += sum(s.n * max(0.0, here - self.share(s, cutoff)) for s in rows)
            until = self.at + timedelta(minutes=self._when(sorted_ - gone))
            if more.get(trip, 0.0) <= gone < 1e-6:
                until = cutoff
            rest = [
                s for s in self._trip.get(trip, []) if trip not in first or s.stage not in ("induct", "manual_sort")
            ]
            missed[trip] = missed.get(trip, 0) + sum(s.n * (1 - self.share(s, until)) for s in rest)
        return {t: round(n) for t, n in missed.items()}

    def _when(self, parcels: float) -> float:
        """The minute by which this many are sorted."""
        lo, hi = 0.0, FAR
        if self.sorted_in(hi) <= parcels:
            return hi
        while hi - lo > 0.001:
            mid = (lo + hi) / 2
            lo, hi = (lo, mid) if self.sorted_in(mid) >= parcels else (mid, hi)
        return hi
