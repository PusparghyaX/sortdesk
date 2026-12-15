"""Questions the agent can ask the database. Each one reads only data up to `as_of`."""

from datetime import datetime
from typing import Any

import psycopg
from typing_extensions import TypedDict

from .planner import Move, shift_end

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


# TODO(Narinthon): PLACEHOLDER KPI SQL, to be rewritten together with the dbt models.
TRIPS_AT_RISK_SQL = """
select
    t.trip_id,
    t.hub_en,
    t.hub_th,
    t.cutoff,
    count(pp.parcel_id)::int as promised,
    count(pp.parcel_id) filter (where pp.arrived_at > %(as_of)s)::int as not_arrived,
    count(pp.parcel_id) filter (
        where pp.arrived_at <= %(as_of)s and (
            -- a mis-sort known by now undoes the first sort until the parcel is sorted again
            case when pp.exception_at <= %(as_of)s
                then pp.sorted_at > pp.exception_at and pp.sorted_at <= %(as_of)s
                else pp.first_sorted_at <= %(as_of)s
            end
        ) is not true
    )::int as waiting_sort,
    count(pp.parcel_id) filter (
        where case when pp.exception_at <= %(as_of)s
            then pp.sorted_at > pp.exception_at and pp.sorted_at <= %(as_of)s
            else pp.first_sorted_at <= %(as_of)s
        end
    )::int as sorted
from kpi.truck t
left join kpi.parcel_progress pp on pp.promised_trip_id = t.trip_id
where t.cutoff > %(as_of)s
  and t.cutoff <= %(as_of)s + make_interval(hours => %(hours)s)
group by t.trip_id, t.hub_en, t.hub_th, t.cutoff
order by waiting_sort desc, t.cutoff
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
), secs as (
    -- seconds after h0; a departure after `as_of` has not happened yet
    select extract(epoch from pp.arrived_at - (select h0 from b))::float8 as ea,
           case when pp.departed_at <= %(as_of)s
               then extract(epoch from pp.departed_at - (select h0 from b))::float8 end as ed
    from kpi.parcel_progress pp
    where pp.arrived_at <= %(as_of)s and pp.arrived_at > (select h0 from b) - interval '48 hours'
    offset 0
), cells as (
    select a.k as a, least(a.ex, d.k) as e, secs.ea > 0 as arrived_in_range,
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
    select a, e, arrived_in_range, left_in, count(*)::int as c from cells group by 1, 2, 3, 4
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
