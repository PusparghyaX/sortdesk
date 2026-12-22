"""Questions the agent can ask the database. Each one reads only data up to `as_of`."""

import math
from datetime import datetime, timedelta
from typing import Any, NotRequired

import psycopg
from typing_extensions import TypedDict

from .causes import Cause
from .planner import MAX_STEPS, STEP_MIN, Move, Outlook, shift_end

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
    causes: NotRequired[list[Cause]]  # what holds its parcels up, for a truck that is not on time


# TODO(Narinthon): PLACEHOLDER KPI SQL, to be rewritten together with the dbt models.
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
    what a shift lead could have known at that moment. Known gap: parcels that already
    missed an earlier truck and roll over to this one are not counted yet.
    """
    if as_of.tzinfo is None:
        raise ValueError("as_of needs a time zone")
    with conn.cursor() as cur:
        cur.execute(TRIPS_AT_RISK_SQL, {"as_of": as_of, "hours": hours, "limit": limit})
        return list(cur.fetchall())  # type: ignore[arg-type]


# TODO(Narinthon): PLACEHOLDER KPI SQL, to be rewritten together with the dbt models.
# Only parcels from the last 48 hours: anything older has left or is a data gap.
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


# moves confirmed so far in the shift running at as_of
CONFIRMED_SQL = """
select moves
from kpi.confirmed_move
where moves_until = %(until)s and moves_from <= %(as_of)s
order by moves_from
"""


def confirmed_moves(conn: psycopg.Connection[Any], as_of: datetime) -> list[list[Move]]:
    """One list of moves per confirmation still in effect at `as_of` (timezone-aware)."""
    with conn.cursor() as cur:
        cur.execute(CONFIRMED_SQL, {"as_of": as_of, "until": shift_end(as_of)})
        rows: list[Any] = cur.fetchall()
    return [r["moves"] for r in rows]


# TODO(Narinthon): PLACEHOLDER KPI SQL. One point per hour ending at `as_of`; the last point is the
# part hour up to as_of. Backlog uses the same 48 h window as the stage queues.
# Every parcel is read once. Instead of testing it against each hour, it gets the number of the hour it
# arrived in (a), the hour it leaves the 48 h window (ex) and the hour it departed in (dd); it is in the
# backlog for the hours a <= k < least(ex, dd). Hour k ends at (k + 1) h after h0, the last one at `as_of`.
_HOUR_OF = "case when ({x}) <= b.lim then least(b.n - 1, greatest(0, ceil(({x}) / 3600.0)::int - 1)) else b.n end"
HOURLY_SQL = f"""
with b as (
    select h0, n, extract(epoch from %(as_of)s::timestamptz - h0) as lim
    from (
        select %(hours)s::int as n,
               date_trunc('hour', %(as_of)s::timestamptz - interval '1 microsecond')
                   - make_interval(hours => %(hours)s - 1) as h0
    ) x
), trucks as (
    -- parcels arrive by the truckload and only the hour they left in matters (its end, or `as_of`), so
    -- the rest works on a few hundred rows; a departure after `as_of` has not happened yet
    select pp.arrived_at, count(*) as n,
           case when pp.departed_at <= %(as_of)s then least(%(as_of)s, interval '1 hour' + date_bin(
               '1 hour', pp.departed_at - interval '1 microsecond', (select h0 from b))) end as departed_at
    from kpi.parcel_progress pp
    where pp.arrived_at <= %(as_of)s and pp.arrived_at > (select h0 from b) - interval '48 hours'
    group by pp.arrived_at, 3
), secs as (
    -- seconds after h0
    select extract(epoch from arrived_at - (select h0 from b))::float8 as ea,
           extract(epoch from departed_at - (select h0 from b))::float8 as ed, n
    from trucks
    offset 0
), cells as (
    select secs.n, a.k as a, least(a.ex, d.k) as e, secs.ea > 0 as arrived_in_range,
           case when secs.ed > 0 then d.k end as left_in
    from secs
    cross join b
    cross join lateral (
        select {_HOUR_OF.format(x="secs.ea")} as k, {_HOUR_OF.format(x="secs.ea + 172800")} as ex
    ) a
    cross join lateral (
        select case when secs.ed is null then b.n else {_HOUR_OF.format(x="secs.ed")} end as k
    ) d
), counted as (
    select a, e, arrived_in_range, left_in, sum(n)::int as c from cells group by 1, 2, 3, 4
)
select b.h0 + make_interval(hours => k) as hour,
    coalesce(sum(c) filter (where arrived_in_range and a = k), 0)::int as received,
    coalesce(sum(c) filter (where left_in = k), 0)::int as dispatched,
    coalesce(sum(c) filter (where a <= k and k < e), 0)::int as backlog
from b
cross join generate_series(0, b.n - 1) as k
left join counted on true
group by b.h0, k
order by k
"""


class HourPoint(TypedDict):
    hour: datetime
    received: int
    dispatched: int
    backlog: int


def hourly_flow(conn: psycopg.Connection[Any], as_of: datetime, hours: int = 12) -> list[HourPoint]:
    """Parcels in, parcels out and backlog for each of the last `hours` hours up to `as_of` (timezone-aware)."""
    with conn.cursor() as cur:
        cur.execute(HOURLY_SQL, {"as_of": as_of, "hours": hours})
        return list(cur.fetchall())  # type: ignore[arg-type]


# TODO(Narinthon): PLACEHOLDER KPI SQL. The plan only (planned_departure), never what happened after `as_of`.
FIRST_DEPARTURE_SQL = "select min(planned_departure) as first from kpi.truck where planned_departure > %(start)s"


def first_planned_departure(conn: psycopg.Connection[Any], shift_start: datetime) -> datetime | None:
    """When the first truck of the shift is planned to leave."""
    with conn.cursor() as cur:
        cur.execute(FIRST_DEPARTURE_SQL, {"start": shift_start})
        row: Any = cur.fetchone()
        return row["first"]


def data_range(conn: psycopg.Connection[Any]) -> tuple[datetime, datetime]:
    """First and last truck cut-off in the data."""
    with conn.cursor() as cur:
        cur.execute("select min(cutoff) as first, max(cutoff) as last from kpi.truck")
        row: Any = cur.fetchone()
        return row["first"], row["last"]


# TODO(Narinthon): PLACEHOLDER KPI SQL, to be rewritten together with the dbt models.
# The desk's shift board. A parcel counts as sorted once it is sorted for good: its first sort,
# or after a mis-sort or no-read, the sort that followed. (trips_at_risk also undoes a first
# sort only once the mis-sort is known; on a 5-minute line the difference is a handful of parcels.)
BOARD_STEP_MIN = 5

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

# every event of the shift to the second, for the chart's finest zoom: when each parcel came off a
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
     where t.planned_departure > %(start)s and t.planned_departure <= %(as_of)s)::int as due_out
"""

BOARD_STAFF_SQL = "select role, planned_heads from kpi.planned_staff where until_ts = %(end)s"

# the chart's targets, from plans known before the shift: the hourly forecast of parcels coming in,
# which every stage has to keep up with, and the parcels promised to each truck planned to leave
# during the shift, which is what should have gone out by each departure
BOARD_PLAN_HOURS_SQL = """
select forecast_hour as hour, parcels
from kpi.volume_plan
where forecast_hour + interval '1 hour' > %(start)s and forecast_hour < %(end)s
order by forecast_hour
"""

BOARD_PLAN_TRUCKS_SQL = """
select t.planned_departure,
    (select count(*) from kpi.parcel_progress pp where pp.promised_trip_id = t.trip_id)::int as promised
from kpi.truck t
where t.planned_departure > %(start)s and t.planned_departure <= %(end)s
order by t.planned_departure, t.trip_id
"""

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


class PlanHour(TypedDict):
    hour: datetime
    parcels: int


class PlanTruck(TypedDict):
    planned_departure: datetime
    promised: int


class Plan(TypedDict):
    hours: list[PlanHour]
    trucks: list[PlanTruck]


class Board(TypedDict):
    flow: list[FlowPoint]
    forecast: int
    due_out: int
    to_load: int
    waiting_yesterday: int
    planned_heads: dict[str, int]
    outages: list[Outage]
    ticks: dict[str, list[tuple[int, int]]]
    plan: Plan


def shift_board(conn: psycopg.Connection[Any], as_of: datetime, start: datetime, end: datetime) -> Board:
    """What the desk shows for the shift from `start` to `end`, up to `as_of` (timezone-aware).

    `flow` is the shift every 5 minutes from `start`, the last point at `as_of` itself: parcels
    received, sorted and dispatched since `start`, and parcels waiting to be sorted. `forecast` is
    what the plan expected to arrive by `as_of`; `due_out` the parcels promised to trucks planned to
    leave by then; `waiting_yesterday` the parcels waiting to be sorted 24 hours before `as_of`.
    `plan` holds what the chart's targets are drawn from: the hourly forecast and each truck's
    planned departure with the parcels promised to it.
    """
    if as_of.tzinfo is None:
        raise ValueError("as_of needs a time zone")
    step = timedelta(minutes=BOARD_STEP_MIN)
    steps = max(0, math.ceil((as_of - start) / step))
    args = {"as_of": as_of, "start": start, "end": end, "step": step.total_seconds()}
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
        cur.execute(BOARD_PLAN_HOURS_SQL, args)
        plan_hours: list[Any] = cur.fetchall()
        cur.execute(BOARD_PLAN_TRUCKS_SQL, args)
        plan_trucks: list[Any] = cur.fetchall()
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
        "plan": {"hours": plan_hours, "trucks": plan_trucks},
    }


# TODO(Narinthon): PLACEHOLDER KPI SQL, to be rewritten together with the dbt models.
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


# TODO(Narinthon): PLACEHOLDER KPI SQL, to be rewritten together with the dbt models.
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


# The desk's estimate of whether each truck makes its cut-off, the same one the truck list shows
# (web/src/lib/pace.ts): the line keeps the pace of its last 15 running minutes and parcels go
# through in the order they reached the centre. The agent ranks trucks by it, so the truck it calls
# most at risk is the one the board marks first.
PACE_LOOK_BACK = timedelta(minutes=15)
TIGHT = timedelta(minutes=10)
# most at risk first: no estimate because the sorter is stopped counts as badly as late
RISK_ORDER = {"late": 0, "stopped": 0, "tight": 1, "short": 2, "ok": 3, "done": 4}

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

    late: after the cut-off. tight: less than 10 minutes before it. ok: earlier. done: nothing left
    to sort. short: all of it here is sorted but some has not reached the centre. stopped: parcels
    wait and the sorter is not sorting, so there is no estimate.
    """
    if trip["waiting_sort"] == 0:
        return ("short" if trip["not_arrived"] > 0 else "done"), None
    if pace["down"] or pace["per_min"] <= 0:
        return "stopped", None
    finish = as_of + timedelta(minutes=(pace["waiting"] if ahead is None else ahead) / pace["per_min"])
    cutoff = trip["cutoff"]
    return ("late" if finish > cutoff else "tight" if finish > cutoff - TIGHT else "ok"), finish


def shift_start(as_of: datetime) -> datetime:
    """When the shift running at `as_of` began (one that ends exactly at `as_of` counts as running)."""
    return shift_end(as_of - timedelta(microseconds=1)) - timedelta(hours=8)


def trips_and_queue(
    conn: psycopg.Connection[Any], as_of: datetime, hours: int = 3, limit: int = 5
) -> tuple[list[TripRisk], dict[int, int]]:
    """`trips_by_risk`, with the `queue_ahead` of those trucks that the ranking worked out on the way."""
    trips = trips_at_risk(conn, as_of, hours=hours, limit=1000)
    if not trips:
        return [], {}
    pace = sort_pace(conn, as_of, shift_start(as_of))
    ahead = queue_ahead(conn, as_of, [t["trip_id"] for t in trips if t["waiting_sort"]])
    for trip in trips:
        trip["on_time"], trip["sorted_by"] = on_time(trip, pace, as_of, ahead.get(trip["trip_id"]))
    trips.sort(key=lambda t: (RISK_ORDER[t["on_time"]], t["cutoff"], -t["waiting_sort"], t["trip_id"]))
    trips = trips[:limit]
    return trips, {t["trip_id"]: ahead[t["trip_id"]] for t in trips if t["trip_id"] in ahead}


def trips_by_risk(conn: psycopg.Connection[Any], as_of: datetime, hours: int = 3, limit: int = 5) -> list[TripRisk]:
    """Trucks whose cut-off is within `hours` of `as_of`, most at risk of missing it first.

    Every truck in the window is estimated, then they are ordered: late or stopped, tight, short,
    ok, done; within each the earliest cut-off first, then the most parcels waiting.
    """
    return trips_and_queue(conn, as_of, hours, limit)[0]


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


def outlook(conn: psycopg.Connection[Any], as_of: datetime) -> Outlook:
    """What the staffing plan looks ahead to: the trucks to make, the parcels expected and the sorter."""
    trips = [t for t in trips_at_risk(conn, as_of, limit=1000) if t["waiting_sort"]]
    ahead = queue_ahead(conn, as_of, [t["trip_id"] for t in trips])
    pace = sort_pace(conn, as_of, shift_start(as_of))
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
    }
