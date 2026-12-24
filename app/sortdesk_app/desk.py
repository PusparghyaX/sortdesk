"""What only the page shows: the trucks being loaded, and how much waits outside the unloading doors.

Read with the same rule as the agent's tools: nothing after `as_of`.
"""

from datetime import datetime
from typing import Any

import psycopg
from typing_extensions import TypedDict

# A truck stays at its door between the cut-off and leaving. One that has not left an hour after its plan was
# cancelled, or its parcels would have been scanned out (the same rule as tools.SAME_HUBS_SQL).
# The capacity is read as JSON so a demo database copied before kpi.truck had one gives null, not an error.
LOADING_SQL = """
select t.trip_id, t.hub_en, t.hub_th, t.cutoff, t.planned_departure,
    (to_jsonb(t) ->> 'capacity')::int as capacity, n.promised, n.unsorted
from kpi.truck t
cross join lateral (
    select count(*)::int as promised,
        count(*) filter (
            where (
                -- at its cut-off: what is sorted after that does not go on it any more
                case when pp.exception_at <= t.cutoff
                    then pp.sorted_at > pp.exception_at and pp.sorted_at <= t.cutoff
                    else pp.first_sorted_at <= t.cutoff
                end
            ) is not true
        )::int as unsorted
    from kpi.parcel_progress pp
    where pp.promised_trip_id = t.trip_id
) n
where t.cutoff <= %(as_of)s and t.cutoff > %(as_of)s - interval '3 hours'
  and (t.departed_at is null or t.departed_at > %(as_of)s)
  and t.planned_departure > %(as_of)s - interval '1 hour'
order by t.planned_departure, n.promised desc
"""

# every truck at the hub whose unloading has not started, however many there are
AT_DOORS_SQL = """
select count(*)::int as trucks, coalesce(sum(parcel_count), 0)::int as parcels, min(actual_arrival) as since
from kpi.inbound_truck
where actual_arrival <= %(as_of)s and actual_arrival > %(as_of)s - interval '24 hours'
  and (unload_start is null or unload_start > %(as_of)s)
"""


class LoadingTruck(TypedDict):
    trip_id: int
    hub_en: str
    hub_th: str
    cutoff: datetime
    planned_departure: datetime
    capacity: int | None
    promised: int
    unsorted: int  # of the parcels promised to it, not sorted by its cut-off: they miss this truck


class AtDoors(TypedDict):
    trucks: int
    parcels: int
    since: datetime | None  # when the one that has waited longest arrived


def loading_trucks(conn: psycopg.Connection[Any], as_of: datetime) -> list[LoadingTruck]:
    """Trucks past their cut-off that have not left, the next to leave first."""
    if as_of.tzinfo is None:
        raise ValueError("as_of needs a time zone")
    with conn.cursor() as cur:
        cur.execute(LOADING_SQL, {"as_of": as_of})
        return list(cur.fetchall())  # type: ignore[arg-type]


def at_doors(conn: psycopg.Connection[Any], as_of: datetime) -> AtDoors:
    """How many inbound trucks wait for their unloading to start, with how many parcels, and since when."""
    if as_of.tzinfo is None:
        raise ValueError("as_of needs a time zone")
    with conn.cursor() as cur:
        cur.execute(AT_DOORS_SQL, {"as_of": as_of})
        return cur.fetchone()  # type: ignore[return-value]
