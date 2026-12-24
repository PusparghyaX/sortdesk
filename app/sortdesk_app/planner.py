"""Which people to move so that the fewest parcels miss their truck.

The floor is looked ahead in 15-minute steps to the end of the shift, at most three hours. In each step
parcels go from the yard to the floor to a chute at the speed of the people there, and the forecast
keeps adding trucks to the yard. CP-SAT picks the heads for each hour: the first hour's change is what
the lead is asked to confirm, the later ones are only shown, because the floor will look different then.

What it assumes: people work at the average speed and can do any of the three jobs, moving takes no
time, a stopped sorter runs again after one step, and loading keeps up (the data has no loading speed).
`evals/planner.py` plays its suggestions back through the simulator, next to the earlier rule and to
no moves at all.
"""

import math
from datetime import datetime, timedelta
from itertools import combinations
from typing import Any, NotRequired
from zoneinfo import ZoneInfo

from ortools.sat.python import cp_model
from typing_extensions import TypedDict

from .floor import Floor, Pile, Shift, Some, Truck, unload

# parcels per hour and station limits from docs/assumptions.md and the simulator's stations
RATE = {"induct": 1700, "manual_sort": 500}
DOCK_RATE = 1500  # one dock takes two unloaders
SORTER_RATE = 11050  # 13,000 rated, 85% usable
MIN_HEADS = {"unload": 2, "induct": 1, "manual_sort": 1}
MAX_HEADS = {"unload": 16, "induct": 6, "manual_sort": 6}
ROLES = ("unload", "induct", "manual_sort")


def use(hub: dict[str, float]) -> None:
    """Count with a hub's own rates and stations (hubdata.SETTINGS) instead of the simulated hub's."""
    global DOCK_RATE, SORTER_RATE
    RATE.update(induct=int(hub["induct_per_person"]), manual_sort=int(hub["manual_sort_per_person"]))
    DOCK_RATE, SORTER_RATE = int(hub["unload_per_dock"]), int(hub["sorter_per_hour"])
    MAX_HEADS.update(
        unload=2 * int(hub["docks"]),
        induct=int(hub["induct_stations"]),
        manual_sort=int(hub["manual_sort_stations"]),
    )


FEW = 10  # parcels left behind that make a truck late; with fewer it is tight, one more trolley gets them on
STEP_MIN = 15
STEPS_PER_HOUR = 60 // STEP_MIN
MAX_STEPS = 3 * STEPS_PER_HOUR
LOT = 20  # parcels are unloaded in lots of 20, one of them large (5%), which goes to manual sort
# what the plan trades off, per parcel: missing a truck is ten times worse than being sorted later,
# and a move has to bring 100 more parcels to a chute to be worth the walk
LATE, SORTED, UNLOADED, MOVE = 40, 4, 1, 400
SOLVE_SECONDS = 2.0  # in CP-SAT's deterministic time, so the same floor gets the same plan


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


def hours_to_clear(role: str, queue: int, heads: int) -> float:
    """How long `heads` people need for what waits at `role` now, with nothing more coming in."""
    rate = heads // 2 * DOCK_RATE if role == "unload" else heads * RATE[role]
    if queue == 0:
        return 0.0
    return queue / rate if rate else float("inf")


class Due(TypedDict):
    """A truck the plan tries to make."""

    cutoff: datetime
    waiting: int  # its parcels not sorted yet
    ahead: int  # parcels sorted before its last one, itself included


class FullTruck(TypedDict):
    """A truck with more parcels sorted for its destination than it holds, in order of cut-off."""

    hub_en: str
    left_behind: int


class Look(TypedDict):
    """What the desk's own estimate of the trucks was made from (tools.look_ahead), in plain numbers, so that a
    plan can be judged by the same one. The rows are the fields of the tuples in floor.py."""

    at: datetime
    trucks: list[list[Any]]
    piles: list[list[Any]]
    some: list[list[Any]]
    shifts: list[list[Any]]
    heads: dict[str, int]  # who the first of the shifts is counted with
    sorter: float  # parcels a minute at most
    cutoffs: list[tuple[int, datetime]]


class Outlook(TypedDict):
    """What is coming that the queues do not show yet."""

    trucks: list[Due]
    arrivals: list[int]  # parcels the forecast expects in each step; missing steps count as none
    sorter_down: bool
    sorter_rate: int | None  # parcels per hour while the sorter runs slow, None at full speed
    full: NotRequired[list[FullTruck]]  # no staffing plan gets more parcels on these
    look: NotRequired[Look]


class Step(TypedDict):
    at: datetime
    heads: dict[str, int]


class Plan(TypedDict):
    moves: list[Move]  # to make now
    steps: list[Step]  # heads per hour, the first after the moves
    missed_before: int  # parcels expected to miss their truck if nobody moves
    missed_after: int
    until: datetime


NOTHING_COMING: Outlook = {"trucks": [], "arrivals": [], "sorter_down": False, "sorter_rate": None}


def _sorter_cap(outlook: Outlook, step: int) -> int:
    if outlook["sorter_down"] and step == 0:
        return 0
    return (outlook["sorter_rate"] or SORTER_RATE) // STEPS_PER_HOUR


class _Floor:
    """The CP-SAT model of the floor, in whole parcels and people. With `stay`, nobody moves."""

    def __init__(
        self,
        queues: dict[str, int],
        heads: dict[str, int],
        outlook: Outlook,
        at: datetime,
        steps: int,
        stay: bool = False,
    ):
        self.model, self.outlook, self.at, self.steps = cp_model.CpModel(), outlook, at, steps
        self.people, self.stay = sum(heads.values()), stay
        self.heads = [
            {r: self.model.new_int_var(0, max(heads[r], MAX_HEADS[r]), f"{r}{b}") for r in ROLES}
            for b in range(math.ceil(steps / STEPS_PER_HOUR))
        ]
        self.moved = [self._staff(b, heads, queues) for b in range(len(self.heads))]
        self.sorted: list[Any] = []
        self.unloaded: list[Any] = []
        self._flow(queues)
        self.missed = [self._missed(t) for t in outlook["trucks"]]

    def _staff(self, block: int, start: dict[str, int], queues: dict[str, int]) -> list[Any]:
        now, before = self.heads[block], self.heads[block - 1] if block else start
        if self.stay:
            for r in ROLES:
                self.model.add(now[r] == start[r])
            return []
        self.model.add(sum(now.values()) == self.people)
        arriving = []
        for r in ROLES:
            # a stage that is already below its minimum may stay there, unless parcels wait and nobody works it
            stranded = not start[r] and queues[r] > 0 and self.people >= sum(MIN_HEADS.values())
            self.model.add(now[r] >= (MIN_HEADS[r] if stranded else min(MIN_HEADS[r], start[r])))
            come = self.model.new_int_var(0, self.people, "")
            self.model.add(come >= now[r] - before[r])
            arriving.append(come)
        return arriving

    def _flow(self, queues: dict[str, int]) -> None:
        m = self.model
        expected = self.outlook["arrivals"]
        yard: Any = queues["unload"]
        floor: Any = queues["induct"]
        manual: Any = queues["manual_sort"]
        for k in range(self.steps):
            h = self.heads[k // STEPS_PER_HOUR]
            most = sum(queues.values()) + sum(expected) + 1
            docks = m.new_int_var(0, MAX_HEADS["unload"] // 2, "")
            lots, inducted, by_hand = (m.new_int_var(0, most, "") for _ in range(3))
            m.add(2 * docks <= h["unload"])
            m.add(LOT * lots <= docks * (DOCK_RATE // STEPS_PER_HOUR))
            yard = yard + (expected[k] if k < len(expected) else 0) - LOT * lots
            m.add(yard >= 0)
            m.add(inducted <= h["induct"] * (RATE["induct"] // STEPS_PER_HOUR))
            m.add(inducted <= _sorter_cap(self.outlook, k))
            floor = floor + (LOT - 1) * lots - inducted
            m.add(floor >= 0)
            m.add(by_hand <= h["manual_sort"] * (RATE["manual_sort"] // STEPS_PER_HOUR))
            manual = manual + lots - by_hand
            m.add(manual >= 0)
            self.sorted.append(inducted + by_hand)
            self.unloaded.append(LOT * lots)

    def _missed(self, truck: Due) -> tuple[Any, int]:
        """(minutes-scaled parcels ahead of the truck's last one that are not sorted by its cut-off, weight).

        Parcels are sorted in the order they came in and the truck's own are taken as evenly spread
        among those ahead, so of every 100 parcels left in front, `weight` are the truck's.
        """
        left = max(0, int((truck["cutoff"] - self.at) / timedelta(minutes=1)))
        full, part = min(self.steps, left // STEP_MIN), left % STEP_MIN
        done = STEP_MIN * sum(self.sorted[:full]) + (part * self.sorted[full] if full < self.steps else 0)
        gap = self.model.new_int_var(0, STEP_MIN * truck["ahead"], "")
        self.model.add(gap >= STEP_MIN * truck["ahead"] - done)
        return gap, max(1, round(100 * truck["waiting"] / truck["ahead"]))

    def solve(self) -> tuple[list[dict[str, int]], int]:
        """(heads per hour, parcels that miss)."""
        self.model.minimize(
            LATE * sum(weight * gap for gap, weight in self.missed)
            - 100 * STEP_MIN * SORTED * sum(self.sorted)
            - 100 * STEP_MIN * UNLOADED * sum(self.unloaded)
            + 100 * STEP_MIN * MOVE * sum(p for block in self.moved for p in block)
        )
        solver = cp_model.CpSolver()
        solver.parameters.num_workers = 1
        solver.parameters.max_deterministic_time = SOLVE_SECONDS
        if solver.solve(self.model) not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            raise RuntimeError("the floor model has no solution")
        heads = [{r: solver.value(h[r]) for r in ROLES} for h in self.heads]
        return heads, sum(round(solver.value(gap) * weight / 100 / STEP_MIN) for gap, weight in self.missed)


def _pairs(before: dict[str, int], after: dict[str, int], queues: dict[str, int]) -> list[Move]:
    spare = {r: before[r] - after[r] for r in ROLES if before[r] > after[r]}
    moves: list[Move] = []
    for to in (r for r in ROLES if after[r] > before[r]):
        need = after[to] - before[to]
        was = hours_to_clear(to, queues[to], before[to])
        for donor in sorted(spare, key=lambda r: -spare[r]):
            people = min(need, spare[donor])
            if people:
                spare[donor] -= people
                need -= people
                moves.append(
                    {
                        "from_role": donor,
                        "to_role": to,
                        "people": people,
                        "hours_before": None if was == float("inf") else round(was, 1),
                        "hours_after": round(hours_to_clear(to, queues[to], after[to]), 1),
                    }
                )
    return moves


def plan(queues: dict[str, int], heads: dict[str, int], at: datetime, outlook: Outlook = NOTHING_COMING) -> Plan:
    """The heads for each hour to the end of the shift, and the moves that start it."""
    start = {r: heads.get(r, 0) for r in ROLES}
    minutes = (shift_end(at) - at) / timedelta(minutes=1)
    steps = max(1, min(MAX_STEPS, math.ceil(minutes / STEP_MIN)))
    # a truck that cuts off after the last step cannot be judged
    until = min(at + timedelta(minutes=steps * STEP_MIN), shift_end(at))
    seen: Outlook = {**outlook, "trucks": [t for t in outlook["trucks"] if t["cutoff"] <= until and t["waiting"]]}
    _, missed_before = _Floor(queues, start, seen, at, steps, stay=True).solve()
    best, missed_after = _Floor(queues, start, seen, at, steps).solve()
    return {
        "moves": _pairs(start, best[0], queues),
        "steps": [{"at": at + timedelta(hours=b), "heads": h} for b, h in enumerate(best)],
        "missed_before": missed_before,
        "missed_after": missed_after,
        "until": until,
    }


def staffed(now: Shift, was: dict[str, int], heads: dict[str, int], sorter: float) -> Shift:
    """The shift `now`, counted with the people it `was`, with these `heads` instead."""
    belt = now.belt * heads["induct"] / was["induct"] if was.get("induct") else heads["induct"] * RATE["induct"] / 60
    return now._replace(
        docks=min(heads["unload"], MAX_HEADS["unload"]) // 2,
        belt=min(belt, sorter),
        by_hand=heads["manual_sort"] * RATE["manual_sort"] / 60,
    )


def _floor(look: Look, heads: dict[str, int]) -> Floor:
    """The desk's look ahead with these people there until the shift ends."""
    here = staffed(Shift(*look["shifts"][0]), look["heads"], heads, look["sorter"])
    piles = {(stage, inbound): Pile(*pile) for stage, inbound, *pile in look["piles"]}
    shifts = [here, *(Shift(*s) for s in look["shifts"][1:])]
    return Floor(look["at"], [Truck(*t) for t in look["trucks"]], piles, [Some(*s) for s in look["some"]], shifts)


def _missed(look: Look, heads: dict[str, int], least: int = FEW) -> int:
    """The parcels that miss their truck, over the trucks the page calls late: those that lose `least` or more."""
    floor = _floor(look, heads)
    return sum(n for trip, cutoff in look["cutoffs"] if (n := floor.missed(trip, cutoff)) >= least)


def hours_at(role: str, queue: int, heads: dict[str, int], look: Look | None = None) -> float:
    """hours_to_clear, but a truck that holds most of the queue is not unloaded faster for the docks beside it."""
    if role != "unload" or not queue or look is None:
        return hours_to_clear(role, queue, heads.get(role, 0))
    here = {t[0]: Truck(*t) for t in look["trucks"] if t[1] <= 0}  # not the ones still on the road
    shift = Shift(*look["shifts"][0])._replace(docks=min(heads.get(role, 0), MAX_HEADS[role]) // 2)
    ends = unload(list(here.values()), [shift, *(Shift(*s) for s in look["shifts"][1:])])
    return max((end for _, end in ends.values()), default=0.0) / 60 if len(ends) == len(here) else float("inf")


def wait_now(look: Look, heads: dict[str, int]) -> float | None:
    """Minutes until a parcel that reaches the hub now is sorted, with the people there. None: nobody would do it."""
    new = Truck(-1, 0.0, 1, 0, False)
    look = {**look, "trucks": [*look["trucks"], list(new)], "some": [list(Some(-1, 0, "unload", -1, 1))]}
    there = _floor(look, {r: heads.get(r, 0) for r in ROLES}).finish(-1)
    return None if there is None else (there - look["at"]) / timedelta(minutes=1)


def can_sort(look: Look, heads: dict[str, int]) -> int:
    """Parcels an hour the people there get through when there is enough to do: what the slowest stage lets by."""
    here = _floor(look, {r: heads.get(r, 0) for r in ROLES}).shifts[0]
    return round(60 * min(here.docks * here.dock_rate, here.belt + here.by_hand))


STAY_BEFORE_END = timedelta(minutes=45)  # nobody changes jobs for the last of the shift
WORTH = 10  # parcels a move has to save for each person who walks
SHORTER = 0.8  # or the share of the time it leaves to a queue of more than an hour


def advise(queues: dict[str, int], heads: dict[str, int], at: datetime, outlook: Outlook = NOTHING_COMING) -> Plan:
    """The plan a shift lead is shown: nobody is asked to walk across the floor for nothing.

    The planner always finds the heads that sort a little sooner. Its moves are judged by the desk's own estimate
    of the trucks up to three hours ahead, over the shift change if there is one, so the parcels it says will miss
    are those the page shows. Of its moves the ones are kept that save parcels, or that really shorten a queue of
    more than an hour. None is suggested while the sorter stands, when nobody knows what it would bring, or in the
    last 45 minutes of the shift.
    """
    best = plan(queues, heads, at, outlook)
    start = {r: heads.get(r, 0) for r in ROLES}
    look = outlook.get("look")
    if look:
        missed = _missed(look, start)
        best = {**best, "missed_before": missed, "missed_after": missed, "until": at + timedelta(hours=3)}
    stay: Plan = {**best, "moves": [], "missed_after": best["missed_before"]}
    stay["steps"] = [{"at": s["at"], "heads": start} for s in best["steps"]]
    if outlook["sorter_down"] or shift_end(at) - at <= STAY_BEFORE_END:
        return stay
    found = [(best["moves"], best["missed_after"])]
    if look:
        some = [list(c) for n in range(1, len(best["moves"]) + 1) for c in combinations(best["moves"], n)]
        # every parcel counts here: a truck that drops below FEW has not saved them all
        every = _missed(look, start, least=1)
        saved = {id(m): every - _missed(look, after_moves(start, m), least=1) for m in some}
        found = [(moves, _missed(look, after_moves(start, moves))) for moves in some]
    else:
        saved = {id(m): best["missed_before"] - after for m, after in found}

    def saves(moves: list[Move], after: int) -> float:
        return saved[id(moves)] - WORTH * sum(m["people"] for m in moves)

    good = [(m, after) for m, after in found if m and saves(m, after) >= 0 and after < best["missed_before"]]
    if good:
        moves, after = max(good, key=lambda g: (saves(*g), -len(g[0])))
    else:
        # nobody makes a truck by it, but a long queue gets shorter
        moves = [m for m in best["moves"] if _shortens(m["to_role"], queues, start, best["moves"], look)]
        if not moves:
            return stay
        after = _missed(look, after_moves(start, moves)) if look else best["missed_after"]
        if after > best["missed_before"]:
            return stay
    then = after_moves(start, moves)
    for m in moves:
        was, now = (hours_at(m["to_role"], queues[m["to_role"]], h, look) for h in (start, then))
        m["hours_before"], m["hours_after"] = None if was == float("inf") else round(was, 1), round(now, 1)
    steps = best["steps"]
    if len(moves) < len(best["moves"]):  # the later hours were planned with the moves that are left out
        steps = [{"at": s["at"], "heads": then} for s in steps]
    return {**best, "moves": moves, "steps": steps, "missed_after": after}


def _shortens(role: str, queues: dict[str, int], start: dict[str, int], moves: list[Move], look: Look | None) -> bool:
    was, now = (hours_at(role, queues[role], heads, look) for heads in (start, after_moves(start, moves)))
    return was > 1 and now <= SHORTER * was


class Behind(TypedDict):
    role: str
    hours: float | None  # None: nobody can work it
    full: bool  # every station is taken, so more people would not help


def still_behind(
    queues: dict[str, int], heads: dict[str, int], moves: list[Move], look: Look | None = None
) -> list[Behind]:
    """Stages that still need more than an hour after the moves."""
    now = after_moves({r: heads.get(r, 0) for r in queues}, moves)
    hours = {r: hours_at(r, queues[r], now, look) for r in queues}
    return [
        # rounded up so that a late stage never reads as exactly one hour
        {"role": r, "hours": None if h == float("inf") else math.ceil(h * 10) / 10, "full": now[r] >= MAX_HEADS[r]}
        for r, h in hours.items()
        if h > 1
    ]
