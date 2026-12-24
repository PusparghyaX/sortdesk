"""What the orders a lead confirmed should do to the trucks from then on. An estimate, for one reader's page.

The scans are recorded, so on their own they never show that somebody did what was ordered. This replays the
decisions over them: the line keeps its recorded pace and order, except that

- moved people make it faster by what they add at the stage that sets its speed, until the shift ends;
- the parcels of a truck to be sorted first that were on the floor then go ahead of all others;
- a truck that is held has a later cut-off;
- an extra truck takes what its truck leaves behind.

Nothing is written, and the recorded figures are what the assistant, LINE and the evals go on reading.
"""

from datetime import datetime, timedelta
from typing import Any

import psycopg
from typing_extensions import TypedDict

from . import desk, planner, tools
from .floor import Floor as LookAhead
from .planner import RATE, Move, after_moves, shift_end


class Ordered(TypedDict):
    kind: str  # rush, hold or extra
    trip_id: int
    minutes: int
    at: datetime


class Moved(TypedDict):
    moves: list[Move]
    heads: dict[str, int]  # before the moves
    queues: dict[str, int]
    at: datetime


class Boost(TypedDict):
    """The line sorts this much more a minute between the two times."""

    at: datetime
    until: datetime
    per_min: float


class After(TypedDict):
    trip_id: int
    cutoff: datetime
    missed: int | None  # None: the sorter is down, nobody knows


class Outcome(TypedDict):
    trucks: list[After]
    boosts: list[Boost]


# As tools.MISS_SQL, with the parcels of the trucks to sort first in front. For those the line has been at work
# since the order, so they have a reach of their own.
MISS_SQL = """
with t as (
    select * from unnest(%(trips)s::int[], %(reach)s::float8[], %(first_reach)s::float8[])
        as t(trip_id, reach, first_reach)
), r as (
    select * from unnest(%(rushed)s::int[], %(since)s::timestamptz[]) as r(trip_id, since)
), w as (
    select pp.promised_trip_id as trip_id, pp.arrived_at, coalesce(pp.unloaded_at <= r.since, false) as first
    from kpi.parcel_progress pp
    left join r on r.trip_id = pp.promised_trip_id
    where pp.arrived_at <= %(as_of)s and pp.arrived_at > %(as_of)s - interval '48 hours'
      and (case when pp.exception_at <= %(as_of)s
                then pp.sorted_at > pp.exception_at and pp.sorted_at <= %(as_of)s
                else pp.first_sorted_at <= %(as_of)s
           end) is not true
), line as (
    select first, arrived_at, count(*) as n, sum(count(*)) over (order by first desc, arrived_at) as upto
    from w
    group by 1, 2
), mine as (
    select trip_id, first, arrived_at, count(*) as n from w where trip_id = any(%(trips)s) group by 1, 2, 3
)
select t.trip_id,
    round(sum(m.n * (1 - least(1, greatest(0,
        (case when m.first then t.first_reach else t.reach end - l.upto + l.n) / l.n
    )))))::int as miss
from t join mine m using (trip_id) join line l using (first, arrived_at)
group by 1
"""


def _per_min(heads: dict[str, int], queues: dict[str, int]) -> float:
    """What the line can sort in a minute: the belt's speed, or the docks' when nothing waits at the belt."""
    belt = heads.get("induct", 0) * RATE["induct"]
    docks = heads.get("unload", 0) // 2 * planner.DOCK_RATE
    return min(planner.SORTER_RATE, belt if queues.get("induct", 0) > belt / 12 else min(belt, docks)) / 60


def boost(m: Moved) -> Boost:
    gain = _per_min(after_moves(m["heads"], m["moves"]), m["queues"]) - _per_min(m["heads"], m["queues"])
    return {"at": m["at"], "until": shift_end(m["at"]), "per_min": max(0.0, gain)}


def _minutes(a: datetime, b: datetime) -> float:
    return max(0.0, (b - a) / timedelta(minutes=1))


class Floor(TypedDict):
    """What the estimate starts from. It takes the longest to read and is the same for every set of orders."""

    cutoffs: dict[int, datetime]  # of the trucks still to cut off
    loading: dict[int, datetime]  # of those past it and still here
    per_min: float  # 0 while the sorter is stopped
    look: LookAhead


def floor(conn: psycopg.Connection[Any], as_of: datetime, hours: int = 3) -> Floor:
    tools.use_hub(conn)
    pace = tools.sort_pace(conn, as_of, tools.shift_start(as_of))
    return {
        "cutoffs": {t["trip_id"]: t["cutoff"] for t in tools.trips_at_risk(conn, as_of, hours=hours, limit=1000)},
        "loading": {t["trip_id"]: t["cutoff"] for t in desk.loading_trucks(conn, as_of)},
        "per_min": 0.0 if pace["down"] else pace["per_min"],
        "look": pace["floor"],
    }


def estimate(
    conn: psycopg.Connection[Any],
    as_of: datetime,
    ordered: list[Ordered],
    moved: list[Moved],
    at: Floor | None = None,
    only: int | None = None,
) -> Outcome:
    """The trucks still at the hub as the orders should leave them, for the orders given by `as_of`.

    `only` one truck is quicker to work out, and comes out the same as among the others."""
    ordered = [o for o in ordered if o["at"] <= as_of]
    boosts = [b for b in map(boost, (m for m in moved if m["at"] <= as_of)) if b["per_min"] > 0]
    if not ordered and not boosts:
        return {"trucks": [], "boosts": []}
    began = min([o["at"] for o in ordered] + [b["at"] for b in boosts])
    held = {o["trip_id"]: timedelta(minutes=o["minutes"]) for o in ordered if o["kind"] == "hold"}
    rushed = {o["trip_id"]: o["at"] for o in ordered if o["kind"] == "rush"}
    extra = {o["trip_id"] for o in ordered if o["kind"] == "extra"}
    none = timedelta(0)

    at = at or floor(conn, as_of)
    # a truck past its cut-off is judged at that moment; one that cut off before the first order is left as it was
    cutoffs = at["cutoffs"] | {trip: cut for trip, cut in at["loading"].items() if cut > began}
    cutoffs = {trip: cut + held.get(trip, none) for trip, cut in cutoffs.items() if only in (None, trip)}
    per_min = at["per_min"]

    def gained(until: datetime) -> float:
        return sum(b["per_min"] * _minutes(b["at"], min(until, b["until"])) for b in boosts)

    # a truck past its cut-off is judged by the scans of that moment
    seen: dict[datetime, list[int]] = {}
    for trip, cut in cutoffs.items():
        if cut <= as_of:
            seen.setdefault(cut, []).append(trip)
    missed: dict[int, int] = {}
    with conn.cursor() as cur:
        for judged, trips in seen.items():
            reach = [per_min * _minutes(judged, cutoffs[t]) + gained(cutoffs[t]) for t in trips]
            since = [per_min * _minutes(rushed[t], judged) if t in rushed else 0.0 for t in trips]
            args = {
                "as_of": judged,
                "trips": trips,
                "reach": reach,
                "first_reach": [a + b for a, b in zip(reach, since, strict=True)],
                "rushed": list(rushed),
                "since": list(rushed.values()),
            }
            cur.execute(MISS_SQL, args)
            rows: list[Any] = cur.fetchall()
            missed |= {t: 0 for t in trips} | {r["trip_id"]: r["miss"] for r in rows}
    # the trucks still to cut off by the same look ahead as the desk's own figures, so that the two agree
    ahead = {trip: cut for trip, cut in cutoffs.items() if cut > as_of}
    more = {trip: gained(cut) for trip, cut in ahead.items()}
    sorted_since = {trip: per_min * _minutes(since, as_of) for trip, since in rushed.items()}
    missed |= at["look"].with_orders(ahead, more, sorted_since)
    trucks: list[After] = []
    for trip, cut in cutoffs.items():
        unknown = not per_min and cut > as_of and trip not in extra
        trucks.append(
            {"trip_id": trip, "cutoff": cut, "missed": None if unknown else 0 if trip in extra else missed[trip]}
        )
    return {"trucks": trucks, "boosts": boosts}
