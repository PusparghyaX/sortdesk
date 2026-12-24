"""What the orders a lead confirmed should do to the trucks from then on. An estimate, for one reader's page.

The scans are recorded, so on their own they never show that somebody did what was ordered. This replays the
decisions over them: the line keeps its recorded pace and order, except that

- moved people work where they went until the shift ends, by the same look ahead the plan was judged by;
- the parcels of a truck to be sorted first that were on the floor then go ahead of all others;
- a truck that is held has a later cut-off;
- an extra truck takes what its truck leaves behind.

Nothing is written, and the recorded figures are what the assistant, LINE and the evals go on reading.
"""

import json
from collections import OrderedDict
from datetime import datetime, timedelta
from typing import Any

import psycopg
from typing_extensions import TypedDict

from . import desk, tools
from .floor import Floor as LookAhead
from .planner import ROLES, Move, after_moves, shift_end, staffed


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


def _with(at: "Floor", moves: list[Move]) -> LookAhead:
    """The look ahead with these moves made, for the rest of the shift."""
    look, was = at["look"], {r: at["heads"].get(r, 0) for r in ROLES}
    if not moves:
        return look
    heads = {r: max(0, n) for r, n in after_moves(was, moves).items()}
    here = staffed(look.shifts[0], was, heads, at["sorter"])
    return LookAhead(look.at, look.trucks, look.piles, look.some, [here, *look.shifts[1:]])


def boost(at: "Floor", m: Moved) -> Boost:
    """What the moves add to the line a minute, over the rest of the shift; `at` is the floor they were made on."""
    until = shift_end(m["at"])
    ahead = max(1.0, min(180.0, _minutes(m["at"], until)))
    gain = 0.0 if not at["per_min"] else _with(at, m["moves"]).sorted_in(ahead) - at["look"].sorted_in(ahead)
    return {"at": m["at"], "until": until, "per_min": max(0.0, gain / ahead)}


_boosts: OrderedDict[str, Boost] = OrderedDict()  # the same few moves are asked about every minute


def _boost_then(conn: psycopg.Connection[Any], as_of: datetime, now: "Floor", m: Moved) -> Boost:
    """boost() on the floor of the moment the moves were confirmed."""
    if m["at"] == as_of:
        return boost(now, m)
    key = json.dumps([conn.info.dbname, m["at"].isoformat(), m["moves"]], sort_keys=True)
    if key not in _boosts:
        _boosts[key] = boost(_line(conn, m["at"]), m)
        while len(_boosts) > 500:
            _boosts.popitem(last=False)
    return _boosts[key]


def _minutes(a: datetime, b: datetime) -> float:
    return max(0.0, (b - a) / timedelta(minutes=1))


class Floor(TypedDict):
    """What the estimate starts from. It takes the longest to read and is the same for every set of orders."""

    cutoffs: dict[int, datetime]  # of the trucks still to cut off
    loading: dict[int, datetime]  # of those past it and still here
    per_min: float  # 0 while the sorter is stopped
    look: LookAhead
    heads: dict[str, int]  # who is there by the scans, without the moves
    sorter: float  # parcels a minute at most


def _line(conn: psycopg.Connection[Any], as_of: datetime) -> Floor:
    pace = tools.sort_pace(conn, as_of, tools.shift_start(as_of))
    return {
        "cutoffs": {},
        "loading": {},
        "per_min": 0.0 if pace["down"] else pace["per_min"],
        "look": pace["floor"],
        "heads": tools.heads(conn, as_of),
        "sorter": tools.sorter_most(pace["floor"], tools.is_slow(conn, as_of)),
    }


def floor(conn: psycopg.Connection[Any], as_of: datetime, hours: int = 3) -> Floor:
    tools.use_hub(conn)
    return {
        **_line(conn, as_of),
        "cutoffs": {t["trip_id"]: t["cutoff"] for t in tools.trips_at_risk(conn, as_of, hours=hours, limit=1000)},
        "loading": {t["trip_id"]: t["cutoff"] for t in desk.loading_trucks(conn, as_of)},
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
    moved = [m for m in moved if m["at"] <= as_of and m["moves"]]
    if not ordered and not moved:
        return {"trucks": [], "boosts": []}
    at = at or floor(conn, as_of)
    boosts = [_boost_then(conn, as_of, at, m) for m in moved]
    began = min([o["at"] for o in ordered] + [b["at"] for b in boosts])
    held = {o["trip_id"]: timedelta(minutes=o["minutes"]) for o in ordered if o["kind"] == "hold"}
    rushed = {o["trip_id"]: o["at"] for o in ordered if o["kind"] == "rush"}
    extra = {o["trip_id"] for o in ordered if o["kind"] == "extra"}
    none = timedelta(0)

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
    # the trucks still to cut off by the same look ahead as the desk's own figures and the plan, so that they agree:
    # what the people moved have added until now, which the scans do not show, then the floor with them in place
    ahead = {trip: cut for trip, cut in cutoffs.items() if cut > as_of}
    more = dict.fromkeys(ahead, gained(as_of))
    here = _with(at, [move for m in moved if shift_end(m["at"]) > as_of for move in m["moves"]])
    sorted_since = {trip: per_min * _minutes(since, as_of) for trip, since in rushed.items()}
    missed |= here.with_orders(ahead, more, sorted_since)
    trucks: list[After] = []
    for trip, cut in cutoffs.items():
        unknown = not per_min and cut > as_of and trip not in extra
        trucks.append(
            {"trip_id": trip, "cutoff": cut, "missed": None if unknown else 0 if trip in extra else missed[trip]}
        )
    return {"trucks": trucks, "boosts": [b for b in boosts if b["per_min"] > 0]}
