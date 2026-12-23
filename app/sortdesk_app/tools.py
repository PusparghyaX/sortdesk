"""Questions the agent can ask the database. Each one reads only data up to `as_of`."""

import logging
import math
from datetime import datetime, timedelta
from itertools import accumulate
from typing import Any, NotRequired

import psycopg
from typing_extensions import TypedDict

from . import planner
from .causes import Cause
from .planner import MAX_STEPS, STEP_MIN, Move, Outlook, shift_end

log = logging.getLogger(__name__)
SOURCE = "kpi.parcel_progress, kpi.truck"


class TripRisk(TypedDict):
    trip_id: int
    hub_en: str
    hub_th: str
    cutoff: datetime
    promised: int
    not_arrived: int
    waiting_sort: int
    sorted: int
    # from trips_by_risk only: the desk's estimate, see on_time()
    on_time: NotRequired[str]
    sorted_by: NotRequired[datetime | None]
    left_behind: NotRequired[int]  # parcels for its destination that will not fit on it, see truck_space()
    capacity: NotRequired[int]
    causes: NotRequired[list[Cause]]  # what holds its parcels up, for a truck that is not on time
    # of the parcels waiting now, how many will not be sorted by the cut-off; None with the sorter stopped
    will_miss: NotRequired[int | None]


# Per truck: parcels promised, not arrived, waiting to be sorted and sorted, as known at `as_of`. A parcel that
# missed an earlier truck is not counted in this one's load (dbt/models/parcel_progress.sql).
TRIPS_AT_RISK_SQL = """
select t.trip_id, t.hub_en, t.hub_th, t.cutoff, n.promised, n.not_arrived, n.waiting_sort, n.sorted
from kpi.truck t
-- counted truck by truck, so only the parcels of these few trucks are read and not the whole table
cross join lateral (
    select
        count(*)::int as promised,
        count(*) filter (where pp.arrived_at > %(as_of)s)::int as not_arrived,
        count(*) filter (
            where pp.arrived_at <= %(as_of)s and (
                -- a mis-sort known by now undoes the first sort until the parcel is sorted again
                case when pp.exception_at <= %(as_of)s
                    then pp.sorted_at > pp.exception_at and pp.sorted_at <= %(as_of)s
                    else pp.first_sorted_at <= %(as_of)s
                end
            ) is not true
        )::int as waiting_sort,
        count(*) filter (
            where case when pp.exception_at <= %(as_of)s
                then pp.sorted_at > pp.exception_at and pp.sorted_at <= %(as_of)s
                else pp.first_sorted_at <= %(as_of)s
            end
        )::int as sorted
    from kpi.parcel_progress pp
    where pp.promised_trip_id = t.trip_id
) n
where t.cutoff > %(as_of)s
  and t.cutoff <= %(as_of)s + make_interval(hours => %(hours)s)
order by n.waiting_sort desc, t.cutoff
limit %(limit)s
"""


def trips_at_risk(conn: psycopg.Connection[Any], as_of: datetime, hours: int = 3, limit: int = 5) -> list[TripRisk]:
    """Trucks whose cut-off is within `hours` of `as_of`, most parcels still waiting to be sorted first.

    `as_of` must be timezone-aware. Nothing after `as_of` is used, so the answer is
    what a shift lead could have known at that moment. These are the parcels promised to the
    truck; those that missed an earlier one and want to come along are counted in truck_space().
    """
    if as_of.tzinfo is None:
        raise ValueError("as_of needs a time zone")
    with conn.cursor() as cur:
        cur.execute(TRIPS_AT_RISK_SQL, {"as_of": as_of, "hours": hours, "limit": limit})
        return list(cur.fetchall())  # type: ignore[arg-type]


def own_data(conn: psycopg.Connection[Any]) -> bool:
    """Whether the database holds a hub's own records. Loading a hub's files adds kpi.hub_setting; the simulated
    hub has none."""
    return conn.execute("select 1 where to_regclass('kpi.hub_setting') is not null").fetchone() is not None


# Parcels waiting at each stage. Only parcels from the last 48 hours: anything older has left or is a data gap.
QUEUES_SQL = """
select
    count(*) filter (where unloaded_at is null or unloaded_at > %(as_of)s)::int as unload,
    count(*) filter (
        where not is_large and unloaded_at <= %(as_of)s and (inducted_at is null or inducted_at > %(as_of)s)
    )::int as induct,
    count(*) filter (
        where ((is_large and unloaded_at <= %(as_of)s) or exception_at <= %(as_of)s)
          and (
              case when exception_at <= %(as_of)s
                  then sorted_at > exception_at and sorted_at <= %(as_of)s
                  else first_sorted_at <= %(as_of)s
              end
          ) is not true
    )::int as manual_sort
from kpi.parcel_progress
where arrived_at <= %(as_of)s and arrived_at > %(as_of)s - interval '48 hours'
"""

HEADS_SQL = """
select role, count(*)::int as heads
from kpi.staff_on_shift
where from_ts <= %(as_of)s and until_ts > %(as_of)s
group by role
"""


def queues(conn: psycopg.Connection[Any], as_of: datetime) -> dict[str, int]:
    """Parcels waiting at each stage at `as_of` (timezone-aware)."""
    with conn.cursor() as cur:
        cur.execute(QUEUES_SQL, {"as_of": as_of})
        return dict(cur.fetchone())  # type: ignore[arg-type]


def heads(conn: psycopg.Connection[Any], as_of: datetime) -> dict[str, int]:
    """People on the floor in each role at `as_of` (timezone-aware)."""
    with conn.cursor() as cur:
        cur.execute(HEADS_SQL, {"as_of": as_of})
        rows: list[Any] = cur.fetchall()
    return {r["role"]: r["heads"] for r in rows}


# Moves confirmed so far in the shift running at as_of. The app writes these itself, at real times, so the
# times go as text: a recorded day played at another date (clock.py) must not move them.
CONFIRMED_SQL = """
select moves
from kpi.confirmed_move
where moves_until = %(until)s::timestamptz and moves_from <= %(as_of)s::timestamptz
order by moves_from
"""


def confirmed_moves(conn: psycopg.Connection[Any], as_of: datetime) -> list[list[Move]]:
    """One list of moves per confirmation still in effect at `as_of` (timezone-aware)."""
    with conn.cursor() as cur:
        cur.execute(CONFIRMED_SQL, {"as_of": as_of.isoformat(), "until": shift_end(as_of).isoformat()})
        rows: list[Any] = cur.fetchall()
    return [r["moves"] for r in rows]


# trucks are planned a day further than parcels come in, and on that day the floor would look dead
RANGE_SQL = """
select min(cutoff) as first, least(max(cutoff), (select max(arrived_at) from kpi.parcel_progress)) as last
from kpi.truck
"""


def data_range(conn: psycopg.Connection[Any]) -> tuple[datetime, datetime]:
    """From the first truck cut-off to the last moment something happens on the floor."""
    with conn.cursor() as cur:
        cur.execute(RANGE_SQL)
        row: Any = cur.fetchone()
        return row["first"], row["last"]


# The desk's shift board. A parcel counts as sorted once it is sorted for good: its first sort,
# or after a mis-sort or no-read, the sort that followed. (trips_at_risk also undoes a first
# sort only once the mis-sort is known; on a 5-minute line the difference is a handful of parcels.)
BOARD_STEP_MIN = 5
LATE_AFTER_MIN = 10  # a truck leaving later than this after its planned time is late

# each event lands on the first step at or after it; anything up to the shift start is step 0
_STEP = "case when {ts} <= %(start)s then 0 else ceil(extract(epoch from {ts} - %(start)s)::float8 / %(step)s)::int end"
BOARD_EVENTS_SQL = f"""
select 'arrive' as kind, {_STEP.format(ts="arrived_at")} as step, count(*)::int as n
from kpi.parcel_progress
where arrived_at <= %(as_of)s and arrived_at > %(start)s - interval '48 hours'
group by 2
union all
select 'sort', {_STEP.format(ts="p.sorted_at")} as step, count(*)::int
from (
    -- a mis-sort found after as_of is not known yet, so the first sort still stands
    select case when exception_at is null or exception_at > %(as_of)s then first_sorted_at
                when sorted_at > exception_at then sorted_at end as sorted_at
    from kpi.parcel_progress
    where arrived_at <= %(as_of)s and arrived_at > %(start)s - interval '48 hours'
) p
where p.sorted_at <= %(as_of)s
group by 2
union all
select 'depart', {_STEP.format(ts="departed_at")} as step, count(*)::int
from kpi.parcel_progress
where departed_at > %(start)s and departed_at <= %(as_of)s
group by 2
"""

# every event of the shift to the second, for the pace of each stage: when each parcel came off a
# truck, was unloaded, went onto the belt, was sorted and left on a truck
BOARD_TICKS_SQL = """
with ev as (
    select 'arrive' as kind, arrived_at as ts from kpi.parcel_progress
    where arrived_at > %(start)s and arrived_at <= %(as_of)s
    union all
    select 'unload', unloaded_at from kpi.parcel_progress
    where unloaded_at > %(start)s and unloaded_at <= %(as_of)s
    union all
    select 'induct', inducted_at from kpi.parcel_progress
    where inducted_at > %(start)s and inducted_at <= %(as_of)s
    union all
    select 'sort', case when exception_at is null or exception_at > %(as_of)s then first_sorted_at
                        when sorted_at > exception_at then sorted_at end
    from kpi.parcel_progress
    where arrived_at <= %(as_of)s and arrived_at > %(start)s - interval '48 hours'
    union all
    select 'depart', departed_at from kpi.parcel_progress
    where departed_at > %(start)s and departed_at <= %(as_of)s
)
select kind, ceil(extract(epoch from ts - %(start)s)::float8)::int as sec, count(*)::int as n
from ev
where ts > %(start)s and ts <= %(as_of)s
group by 1, 2
order by 1, 2
"""

BOARD_WAITING_SQL = """
with p as (
    select arrived_at, departed_at,
        case when exception_at is null or exception_at > %(at)s then first_sorted_at
             when sorted_at > exception_at then sorted_at end as sorted_at
    from kpi.parcel_progress
    where arrived_at <= %(at)s and arrived_at > %(at)s - interval '48 hours'
)
select
    count(*) filter (where sorted_at is null or sorted_at > %(at)s)::int as to_sort,
    count(*) filter (where sorted_at <= %(at)s and (departed_at is null or departed_at > %(at)s))::int as to_load
from p
"""


class Waiting(TypedDict):
    to_sort: int  # in the hub and not sorted yet: on inbound trucks, in a queue or on the belt
    to_load: int  # sorted, waiting for a truck


def waiting(conn: psycopg.Connection[Any], as_of: datetime) -> Waiting:
    """What is in the hub at `as_of` (timezone-aware), before and after sorting."""
    with conn.cursor() as cur:
        cur.execute(BOARD_WAITING_SQL, {"at": as_of})
        return cur.fetchone()  # type: ignore[return-value]


# the forecast is per hour; the hour `as_of` falls in counts for the part of it that has gone
BOARD_PLAN_SQL = """
select
    (select coalesce(round(sum(parcels * extract(epoch from
                least(%(as_of)s, forecast_hour + interval '1 hour') - greatest(%(start)s, forecast_hour)) / 3600)), 0)
     from kpi.volume_plan
     where forecast_hour < %(as_of)s and forecast_hour + interval '1 hour' > %(start)s)::int as forecast,
    (select count(pp.parcel_id)
     from kpi.truck t
     join kpi.parcel_progress pp on pp.promised_trip_id = t.trip_id
     where t.planned_departure > %(start)s
       and t.planned_departure <= %(as_of)s - make_interval(mins => %(grace)s))::int as due_out
"""

BOARD_STAFF_SQL = "select role, planned_heads from kpi.planned_staff where until_ts = %(end)s"

BOARD_OUTAGE_SQL = """
select greatest(start_ts, %(start)s) as start, least(end_ts, %(as_of)s) as "end",
       end_ts > %(as_of)s as ongoing, state
from kpi.sorter_outage
where start_ts < %(as_of)s and end_ts > %(start)s
order by start_ts
"""


class FlowPoint(TypedDict):
    at: datetime
    received: int
    sorted: int
    dispatched: int
    waiting: int


class Outage(TypedDict):
    start: datetime
    end: datetime
    ongoing: bool
    state: str


class Board(TypedDict):
    flow: list[FlowPoint]
    forecast: int
    due_out: int
    to_load: int
    waiting_yesterday: int
    planned_heads: dict[str, int]
    outages: list[Outage]
    ticks: dict[str, list[tuple[int, int]]]
    yesterday: list[int]


def shift_board(conn: psycopg.Connection[Any], as_of: datetime, start: datetime, end: datetime) -> Board:
    """What the desk shows for the shift from `start` to `end`, up to `as_of` (timezone-aware).

    `flow` is the shift every 5 minutes from `start`, the last point at `as_of` itself: parcels
    received, sorted and dispatched since `start`, and parcels waiting to be sorted. `forecast` is
    what the plan expected to arrive by `as_of`; `due_out` the parcels promised to trucks that should
    have left by then, given the LATE_AFTER_MIN every truck gets; `waiting_yesterday` the parcels
    waiting to be sorted 24 hours before `as_of`.
    `yesterday` is the parcels waiting to be sorted every 5 minutes through the whole of the same
    shift the day before, which is over by `as_of`; empty when the data does not go back that far.
    """
    if as_of.tzinfo is None:
        raise ValueError("as_of needs a time zone")
    step = timedelta(minutes=BOARD_STEP_MIN)
    steps = max(0, math.ceil((as_of - start) / step))
    args = {"as_of": as_of, "start": start, "end": end, "step": step.total_seconds(), "grace": LATE_AFTER_MIN}
    count = {kind: [0] * (steps + 1) for kind in ("arrive", "sort", "depart")}
    with conn.cursor() as cur:
        cur.execute(BOARD_EVENTS_SQL, args)
        for row in cur.fetchall():
            count[row["kind"]][row["step"]] += row["n"]
        # step 0 is everything up to the start: it sets the waiting line, not the shift's totals
        first = {"arrive": count["arrive"][0], "sort": count["sort"][0]}
        cur.execute(BOARD_WAITING_SQL, {"at": as_of})
        now: Any = cur.fetchone()
        cur.execute(BOARD_WAITING_SQL, {"at": as_of - timedelta(days=1)})
        yesterday: Any = cur.fetchone()
        cur.execute(BOARD_PLAN_SQL, args)
        plan: Any = cur.fetchone()
        cur.execute(BOARD_STAFF_SQL, args)
        staff = {r["role"]: r["planned_heads"] for r in cur.fetchall()}
        cur.execute(BOARD_OUTAGE_SQL, args)
        outages: list[Any] = cur.fetchall()
        day = timedelta(days=1)
        change = [0] * (math.ceil((end - start) / step) + 1)
        came = 0
        cur.execute(BOARD_EVENTS_SQL, {**args, "as_of": end - day, "start": start - day})
        for row in cur.fetchall():
            if row["kind"] == "arrive":
                change[row["step"]] += row["n"]
                came += row["n"]
            elif row["kind"] == "sort":
                change[row["step"]] -= row["n"]
        cur.execute(BOARD_TICKS_SQL, args)
        ticks: dict[str, list[tuple[int, int]]] = {k: [] for k in ("arrive", "unload", "induct", "sort", "depart")}
        for row in cur.fetchall():
            ticks[row["kind"]].append((row["sec"], row["n"]))

    flow: list[FlowPoint] = []
    arrived = sorted_ = dispatched = 0
    for k in range(steps + 1):
        arrived += count["arrive"][k]
        sorted_ += count["sort"][k]
        dispatched += count["depart"][k]
        flow.append(
            {
                "at": min(start + k * step, as_of) if k else start,
                "received": arrived - first["arrive"],
                "sorted": sorted_ - first["sort"],
                "dispatched": dispatched,
                "waiting": arrived - sorted_,
            }
        )
    return {
        "flow": flow,
        "forecast": plan["forecast"],
        "due_out": plan["due_out"],
        "to_load": now["to_load"],
        "waiting_yesterday": yesterday["to_sort"],
        "planned_heads": staff,
        "outages": outages,
        "ticks": ticks,
        "yesterday": list(accumulate(change)) if came else [],
    }


# Inbound trucks the desk cares about at `as_of`: those at a dock with parcels still on board, and
# those due in the next two hours or overdue. A time after `as_of` is never shown: a truck that has
# not arrived by then has no arrival time, and one not yet unloading has no unload start.
INBOUND_SQL = """
with t as (
    select trip_id, origin_code, planned_arrival, dock, parcel_count,
        case when actual_arrival <= %(as_of)s then actual_arrival end as arrived_at,
        case when unload_start <= %(as_of)s then unload_start end as unload_start
    from kpi.inbound_truck
    where planned_arrival > %(as_of)s - interval '12 hours'
      and planned_arrival <= %(as_of)s + make_interval(hours => %(hours)s)
), off as (
    select inbound_trip_id as trip_id, count(*)::int as unloaded
    from kpi.parcel_progress
    where inbound_trip_id in (select trip_id from t where arrived_at is not null)
      and unloaded_at <= %(as_of)s
      -- planned in the last 12 hours, so it came in the last day; without this the whole table is read
      and arrived_at > %(as_of)s - interval '24 hours' and arrived_at <= %(as_of)s
    group by 1
)
select t.trip_id, t.origin_code, t.planned_arrival, t.arrived_at, t.dock, t.unload_start,
       t.parcel_count, coalesce(off.unloaded, 0) as unloaded
from t
left join off using (trip_id)
where (t.arrived_at is not null and coalesce(off.unloaded, 0) < t.parcel_count)
   or t.arrived_at is null
order by coalesce(t.arrived_at, t.planned_arrival)
limit %(limit)s
"""


class InboundTruck(TypedDict):
    trip_id: int
    origin_code: str
    planned_arrival: datetime
    arrived_at: datetime | None
    dock: str | None
    unload_start: datetime | None
    parcel_count: int
    unloaded: int


def inbound_trucks(
    conn: psycopg.Connection[Any], as_of: datetime, hours: int = 2, limit: int = 8
) -> list[InboundTruck]:
    """Inbound trucks at a dock with parcels still on board, then those due within `hours`."""
    if as_of.tzinfo is None:
        raise ValueError("as_of needs a time zone")
    with conn.cursor() as cur:
        cur.execute(INBOUND_SQL, {"as_of": as_of, "hours": hours, "limit": limit})
        return list(cur.fetchall())  # type: ignore[arg-type]


# Where each truck's last waiting parcel stands in the line to be sorted. Parcels go through
# roughly in the order they reached the centre, so it is the number of parcels waiting that
# arrived no later than that one (itself included). Ties: a whole inbound truck arrives at once.
QUEUE_AHEAD_SQL = """
with w as (
    select promised_trip_id, arrived_at
    from kpi.parcel_progress
    where arrived_at <= %(as_of)s and arrived_at > %(as_of)s - interval '48 hours'
      and (case when exception_at <= %(as_of)s
                then sorted_at > exception_at and sorted_at <= %(as_of)s
                else first_sorted_at <= %(as_of)s
           end) is not true
), last as (
    select promised_trip_id as trip_id, max(arrived_at) as last_in
    from w
    where promised_trip_id = any(%(trips)s)
    group by 1
), line as (
    -- one running total over the arrival times, instead of counting the line again for every truck
    select arrived_at, sum(count(*)) over (order by arrived_at)::int as ahead
    from w
    group by 1
)
select last.trip_id, line.ahead
from last
join line on line.arrived_at = last.last_in
"""


def queue_ahead(conn: psycopg.Connection[Any], as_of: datetime, trip_ids: list[int]) -> dict[int, int]:
    """For each truck with parcels waiting, how many waiting parcels go through up to its last one."""
    if as_of.tzinfo is None:
        raise ValueError("as_of needs a time zone")
    if not trip_ids:
        return {}
    with conn.cursor() as cur:
        cur.execute(QUEUE_AHEAD_SQL, {"as_of": as_of, "trips": trip_ids})
        return {r["trip_id"]: r["ahead"] for r in cur.fetchall()}


# The desk's estimate of whether each truck makes its cut-off: the line keeps the pace of its last 15
# running minutes and parcels go through in the order they reached the centre. The page, the assistant
# and LINE all show this one, so the truck called most at risk is the one the board marks first.
PACE_LOOK_BACK = timedelta(minutes=15)
TIGHT = timedelta(minutes=10)
FULL_LEAST = 20  # parcels left behind that make a truck "full"; fewer is within the estimate's error
# most at risk first: no estimate because the sorter is stopped counts as badly as late
RISK_ORDER = {"late": 0, "stopped": 0, "full": 0, "tight": 1, "short": 2, "ok": 3, "done": 4}

PACE_DOWN_SQL = """
select greatest(start_ts, %(start)s) as start, least(end_ts, %(as_of)s) as "end", end_ts > %(as_of)s as ongoing
from kpi.sorter_outage
where state = 'down' and start_ts < %(as_of)s and end_ts > %(start)s
order by start_ts
"""

# parcels sorted for good (as the shift board counts them) inside the given stretches of time
PACE_SORTED_SQL = """
with p as (
    select case when exception_at is null or exception_at > %(as_of)s then first_sorted_at
                when sorted_at > exception_at then sorted_at end as sorted_at
    from kpi.parcel_progress
    where arrived_at <= %(as_of)s and arrived_at > %(start)s - interval '48 hours'
)
select count(*)::int as n
from p
join unnest(%(lo)s::timestamptz[], %(hi)s::timestamptz[]) as w(lo, hi)
  on p.sorted_at > w.lo and p.sorted_at <= w.hi
"""


STOP_SQL = """
select start_ts as start, case when end_ts <= %(as_of)s then end_ts end as ended
from kpi.sorter_outage
where state = 'down' and start_ts <= %(as_of)s and end_ts > %(as_of)s - interval '3 hours'
order by start_ts desc
limit 1
"""


class SorterStop(TypedDict):
    start: datetime
    ended: datetime | None  # None while it is still stopped


def sorter_stop(conn: psycopg.Connection[Any], as_of: datetime) -> SorterStop | None:
    """The last time the sorter stopped, if it is still stopped at `as_of` or ran again in the 3 hours before."""
    with conn.cursor() as cur:
        cur.execute(STOP_SQL, {"as_of": as_of})
        return cur.fetchone()  # type: ignore[return-value]


class Pace(TypedDict):
    per_min: float  # parcels sorted per minute over the last 15 minutes the line was running
    waiting: int  # parcels waiting to be sorted at as_of
    down: bool  # the sorter is stopped at as_of


Span = tuple[datetime, datetime]


def _running(start: datetime, as_of: datetime, stops: list[Span]) -> list[Span]:
    """The last PACE_LOOK_BACK of running time before `as_of`, not before `start`, as stretches newest first."""
    left, hi, out = PACE_LOOK_BACK, as_of, []
    for a, b in sorted(stops, key=lambda s: s[1], reverse=True) + [(start, start)]:
        if b < hi:
            lo = max(b, hi - left)
            out.append((lo, hi))
            left -= hi - lo
        hi = min(hi, a)
        if left <= timedelta(0) or hi <= start:
            break
    return [(lo, hi) for lo, hi in out if hi > lo]


def sort_pace(conn: psycopg.Connection[Any], as_of: datetime, start: datetime) -> Pace:
    """How fast the line is sorting at `as_of` in the shift that began at `start`. Stops are left out."""
    args = {"as_of": as_of, "start": start}
    with conn.cursor() as cur:
        cur.execute(PACE_DOWN_SQL, args)
        downs: list[Any] = cur.fetchall()
        stretches = _running(start, as_of, [(d["start"], d["end"]) for d in downs])
        cur.execute(PACE_SORTED_SQL, args | {"lo": [s[0] for s in stretches], "hi": [s[1] for s in stretches]})
        sorted_: Any = cur.fetchone()
        cur.execute(BOARD_WAITING_SQL, {"at": as_of})
        waiting: Any = cur.fetchone()
    minutes = sum((hi - lo for lo, hi in stretches), timedelta(0)) / timedelta(minutes=1)
    return {
        "per_min": sorted_["n"] / minutes if minutes else 0.0,
        "waiting": waiting["to_sort"],
        "down": any(d["ongoing"] for d in downs),
    }


def on_time(trip: TripRisk, pace: Pace, as_of: datetime, ahead: int | None = None) -> tuple[str, datetime | None]:
    """(state, when its last waiting parcel should be sorted), as the truck list works them out.

    full: more parcels for its destination than it holds, so sorting faster would not get them on.
    late: after the cut-off. tight: less than 10 minutes before it. ok: earlier. done: nothing left
    to sort. short: all of it here is sorted but some has not reached the centre. stopped: parcels
    wait and the sorter is not sorting, so there is no estimate.
    """
    full = trip.get("left_behind", 0) >= FULL_LEAST
    if trip["waiting_sort"] == 0:
        return ("full" if full else "short" if trip["not_arrived"] > 0 else "done"), None
    if pace["down"] or pace["per_min"] <= 0:
        return ("full" if full else "stopped"), None
    finish = as_of + timedelta(minutes=(pace["waiting"] if ahead is None else ahead) / pace["per_min"])
    cutoff = trip["cutoff"]
    if full:
        return "full", finish
    return ("late" if finish > cutoff else "tight" if finish > cutoff - TIGHT else "ok"), finish


def shift_start(as_of: datetime) -> datetime:
    """When the shift running at `as_of` began (one that ends exactly at `as_of` counts as running)."""
    return shift_end(as_of - timedelta(microseconds=1)) - timedelta(hours=8)


# The trucks still at the dock that share their destination with the given ones, up to the last of them:
# a truck takes what is there, so what one leaves behind is on the next one's floor. One that has not
# left an hour after its plan was cancelled, or its parcels would have been scanned out.
SAME_HUBS_SQL = """
select trip_id, hub_id, cutoff, capacity
from kpi.truck
where hub_id in (select hub_id from kpi.truck where trip_id = any(%(trips)s))
  and cutoff > %(as_of)s - interval '3 hours'
  and cutoff <= (select max(cutoff) from kpi.truck where trip_id = any(%(trips)s))
  and (cutoff > %(as_of)s or (departed_at is null or departed_at > %(as_of)s)
       and planned_departure > %(as_of)s - interval '1 hour')
order by hub_id, cutoff
"""

# For each truck, the parcels for its destination that are sorted and still here (`ready`), and those in the
# line that get sorted by its cut-off if the line sorts `reach` more parcels until then (`coming`).
SPACE_SQL = """
with t as (
    select * from unnest(%(trips)s::int[], %(hubs)s::int[], %(cutoffs)s::timestamptz[], %(reach)s::float8[])
        as t(trip_id, hub_id, cutoff, reach)
), p as (
    select dest_hub_id as hub_id, arrived_at, sorted_at
    from (
        select dest_hub_id, arrived_at, departed_at,
            case when exception_at is null or exception_at > %(as_of)s then first_sorted_at
                 when sorted_at > exception_at then sorted_at end as sorted_at
        from kpi.parcel_progress
        where arrived_at <= %(as_of)s and arrived_at > %(as_of)s - interval '48 hours'
    ) x
    where departed_at is null or departed_at > %(as_of)s
), line as (
    -- an inbound truck's parcels arrive at once, so each step of the line is one truck
    select arrived_at, count(*) as n, sum(count(*)) over (order by arrived_at) as upto
    from p
    where sorted_at is null or sorted_at > %(as_of)s
    group by 1
), waiting as (
    select hub_id, arrived_at, count(*) as n
    from p
    where (sorted_at is null or sorted_at > %(as_of)s) and hub_id = any(%(hubs)s)
    group by 1, 2
), ready as (
    select t.trip_id, count(*) as n
    from t join p on p.hub_id = t.hub_id and p.sorted_at <= least(t.cutoff, %(as_of)s)
    group by 1
), coming as (
    select t.trip_id, sum(w.n * least(1, greatest(0, (t.reach - line.upto + line.n) / line.n))) as n
    from t join waiting w using (hub_id) join line using (arrived_at)
    group by 1
)
select t.trip_id, coalesce(ready.n, 0)::int as ready, round(coalesce(coming.n, 0))::int as coming
from t left join ready using (trip_id) left join coming using (trip_id)
"""


class Space(TypedDict):
    capacity: int
    left_behind: int


def truck_space(conn: psycopg.Connection[Any], as_of: datetime, trip_ids: list[int], pace: Pace) -> dict[int, Space]:
    """For each truck, how many parcels for its destination will be sorted by its cut-off and not fit on it.

    Counts every parcel for the destination, also those that missed an earlier truck and those promised to
    a later one, because a truck takes what is sorted. The trucks before it to the same place are filled
    first. With the sorter stopped only what is sorted already counts. Empty when kpi.truck has no
    capacity yet (a demo database copied before it was added).
    """
    if not trip_ids:
        return {}
    try:
        with conn.cursor() as cur:
            cur.execute(SAME_HUBS_SQL, {"as_of": as_of, "trips": trip_ids})
            trucks: list[Any] = cur.fetchall()
    except psycopg.errors.UndefinedColumn:
        conn.rollback()
        log.warning("kpi.truck has no capacity: full trucks are not estimated (see docs/deploy.md)")
        return {}
    per_min = 0.0 if pace["down"] else pace["per_min"]
    args = {
        "as_of": as_of,
        "trips": [t["trip_id"] for t in trucks],
        "hubs": [t["hub_id"] for t in trucks],
        "cutoffs": [t["cutoff"] for t in trucks],
        "reach": [per_min * max(0.0, (t["cutoff"] - as_of) / timedelta(minutes=1)) for t in trucks],
    }
    with conn.cursor() as cur:
        cur.execute(SPACE_SQL, args)
        there: dict[int, Any] = {r["trip_id"]: r for r in cur.fetchall()}
    space: dict[int, Space] = {}
    gone: dict[int, int] = {}  # per destination, on the trucks before
    for t in trucks:
        row = there[t["trip_id"]]
        load = max(0, row["ready"] + row["coming"] - gone.get(t["hub_id"], 0))
        gone[t["hub_id"]] = gone.get(t["hub_id"], 0) + min(load, t["capacity"])
        space[t["trip_id"]] = {"capacity": t["capacity"], "left_behind": max(0, load - t["capacity"])}
    return {t: space[t] for t in trip_ids if t in space}


def trips_by_risk(conn: psycopg.Connection[Any], as_of: datetime, hours: int = 3, limit: int = 5) -> list[TripRisk]:
    """Trucks whose cut-off is within `hours` of `as_of`, most at risk of leaving parcels behind first.

    Every truck in the window is estimated, then they are ordered: late, stopped or full, tight, short,
    ok, done; within each the earliest cut-off first, then the most parcels waiting.
    """
    trips = trips_at_risk(conn, as_of, hours=hours, limit=1000)
    if not trips:
        return []
    pace = sort_pace(conn, as_of, shift_start(as_of))
    ahead = queue_ahead(conn, as_of, [t["trip_id"] for t in trips if t["waiting_sort"]])
    space = truck_space(conn, as_of, [t["trip_id"] for t in trips], pace)
    miss = will_miss(conn, as_of, [t for t in trips if t["waiting_sort"]], pace)
    known = not pace["down"] and pace["per_min"] > 0
    for trip in trips:
        trip["will_miss"] = miss.get(trip["trip_id"], 0) if known or not trip["waiting_sort"] else None
        if room := space.get(trip["trip_id"]):
            trip["capacity"], trip["left_behind"] = room["capacity"], room["left_behind"]
        trip["on_time"], trip["sorted_by"] = on_time(trip, pace, as_of, ahead.get(trip["trip_id"]))
    trips.sort(key=lambda t: (RISK_ORDER[t["on_time"]], t["cutoff"], -t["waiting_sort"], t["trip_id"]))
    return trips[:limit]


# Of each truck's waiting parcels, those the line does not get to by the cut-off if it sorts `reach` more
# parcels until then, in the order they reached the centre (as SPACE_SQL counts the ones it does get to).
MISS_SQL = """
with t as (
    select * from unnest(%(trips)s::int[], %(reach)s::float8[]) as t(trip_id, reach)
), w as (
    select promised_trip_id as trip_id, arrived_at
    from kpi.parcel_progress
    where arrived_at <= %(as_of)s and arrived_at > %(as_of)s - interval '48 hours'
      and (case when exception_at <= %(as_of)s
                then sorted_at > exception_at and sorted_at <= %(as_of)s
                else first_sorted_at <= %(as_of)s
           end) is not true
), line as (
    select arrived_at, count(*) as n, sum(count(*)) over (order by arrived_at) as upto
    from w
    group by 1
), mine as (
    select trip_id, arrived_at, count(*) as n from w where trip_id = any(%(trips)s) group by 1, 2
)
select t.trip_id, round(sum(m.n * (1 - least(1, greatest(0, (t.reach - l.upto + l.n) / l.n)))))::int as miss
from t join mine m using (trip_id) join line l using (arrived_at)
group by 1
"""


def will_miss(conn: psycopg.Connection[Any], as_of: datetime, trips: list[TripRisk], pace: Pace) -> dict[int, int]:
    """For each truck, how many of its waiting parcels will not be sorted by its cut-off at the pace of now.

    What a late truck stands to lose: a truck can be late by an hour over ten parcels. Empty while the
    sorter is not sorting, because then nobody knows.
    """
    if pace["down"] or pace["per_min"] <= 0 or not trips:
        return {}
    reach = [pace["per_min"] * max(0.0, (t["cutoff"] - as_of) / timedelta(minutes=1)) for t in trips]
    with conn.cursor() as cur:
        cur.execute(MISS_SQL, {"as_of": as_of, "trips": [t["trip_id"] for t in trips], "reach": reach})
        return {r["trip_id"]: r["miss"] for r in cur.fetchall()}


# parcels the forecast expects in each step after `as_of`, from the plan known before the shift
ARRIVALS_SQL = """
select round(v.parcels * %(step)s / 60.0)::int as parcels
from generate_series(0, %(steps)s - 1) as k
left join kpi.volume_plan v
  on v.forecast_hour = date_trunc('hour', %(as_of)s::timestamptz + make_interval(mins => k * %(step)s))
order by k
"""

SLOW_SQL = """
select 1 from kpi.sorter_outage where state = 'slow' and start_ts <= %(as_of)s and end_ts > %(as_of)s
"""


_hub_asked = False


def use_hub(conn: psycopg.Connection[Any]) -> None:
    """Before anything is planned: the rates and stations of the hub in the database, if its own files brought
    them (hubdata.py). Asked once, so the app starts again after a load."""
    global _hub_asked
    if _hub_asked:
        return
    with conn.cursor() as cur:
        if cur.execute("select 1 where to_regclass('kpi.hub_setting') is not null").fetchone():
            planner.use({r["setting"]: r["value"] for r in cur.execute("select setting, value from kpi.hub_setting")})
    _hub_asked = True


def outlook(conn: psycopg.Connection[Any], as_of: datetime) -> Outlook:
    """What the staffing plan looks ahead to: the trucks to make, the parcels expected and the sorter."""
    use_hub(conn)
    every = sorted(trips_at_risk(conn, as_of, limit=1000), key=lambda t: t["cutoff"])
    trips = [t for t in every if t["waiting_sort"]]
    ahead = queue_ahead(conn, as_of, [t["trip_id"] for t in trips])
    pace = sort_pace(conn, as_of, shift_start(as_of))
    space = truck_space(conn, as_of, [t["trip_id"] for t in every], pace)
    with conn.cursor() as cur:
        cur.execute(ARRIVALS_SQL, {"as_of": as_of, "step": STEP_MIN, "steps": MAX_STEPS})
        rows: list[Any] = cur.fetchall()
        slow = cur.execute(SLOW_SQL, {"as_of": as_of}).fetchone() is not None
    return {
        "trucks": [
            # a parcel older than the 48 h window is not in the line, so `ahead` can lack the truck
            {"cutoff": t["cutoff"], "waiting": t["waiting_sort"], "ahead": max(ahead[t["trip_id"]], t["waiting_sort"])}
            for t in trips
            if t["trip_id"] in ahead
        ],
        "arrivals": [r["parcels"] or 0 for r in rows],
        "sorter_down": pace["down"],
        "sorter_rate": round(pace["per_min"] * 60) if slow else None,
        "full": [
            {"hub_en": t["hub_en"], "left_behind": space[t["trip_id"]]["left_behind"]}
            for t in every
            if t["trip_id"] in space and space[t["trip_id"]]["left_behind"] >= FULL_LEAST
        ],
    }
