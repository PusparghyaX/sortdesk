"""What one shift leaves to the next: its figures beside the same shift a day earlier, every truck with what
missed it and why, and the floor the next lead takes over. Reads nothing after `as_of`.
"""

from datetime import datetime, timedelta
from typing import Any

import psycopg
from typing_extensions import TypedDict

from . import desk, summary, tools
from .summary import Cause, Summary

NEXT_HOURS = 3  # how far ahead the next lead is shown the trucks, as on the desk, so both name one total

# The trucks of the shift: due to leave in it, or gone in it. What missed a truck is what of its promised
# parcels was not sorted at its cut-off, as on the desk (desk.LOADING_SQL).
TRUCKS_SQL = """
select t.trip_id, t.hub_th as destination, t.hub_en as destination_en, t.cutoff, t.planned_departure,
    case when t.departed_at <= %(as_of)s then t.departed_at end as departed_at,
    (to_jsonb(t) ->> 'capacity')::int as capacity, n.promised, n.missed
from kpi.truck t
cross join lateral (
    select count(*)::int as promised,
        count(*) filter (
            where (
                case when pp.exception_at <= t.cutoff
                    then pp.sorted_at > pp.exception_at and pp.sorted_at <= t.cutoff
                    else pp.first_sorted_at <= t.cutoff
                end
            ) is not true
        )::int as missed
    from kpi.parcel_progress pp
    where pp.promised_trip_id = t.trip_id
) n
where t.cutoff <= %(as_of)s
  and (t.planned_departure > %(start)s and t.planned_departure <= %(as_of)s
       or t.departed_at > %(start)s and t.departed_at <= %(as_of)s)
order by t.planned_departure, t.trip_id
"""


class Truck(TypedDict):
    trip_id: int
    destination: str
    destination_en: str
    cutoff: datetime
    planned_departure: datetime
    departed_at: datetime | None
    capacity: int | None
    promised: int
    missed: int  # not sorted at its cut-off
    left_behind: int  # sorted in time, but the truck was full
    late_minutes: int  # 0 for a truck that left within the minutes of grace
    causes: list[Cause]


class Figures(TypedDict):
    received: int
    dispatched: int
    backlog: int
    trucks: int
    on_time: int
    missed: int
    left_behind: int


class Handover(TypedDict):
    summary: Summary
    over: bool
    figures: Figures
    day_before: Figures | None  # the same shift, at the same time, a day earlier
    trucks: list[Truck]
    next_trucks: list[tools.TripRisk]
    at_doors: desk.AtDoors


def _trucks(conn: psycopg.Connection[Any], s: Summary) -> list[Truck]:
    with conn.cursor() as cur:
        cur.execute(TRUCKS_SQL, {"start": s["shift_start"], "as_of": s["as_of"]})
        rows: list[Any] = cur.fetchall()
    late = {t["trip_id"]: t for t in s["late_trucks"]}
    full = {t["trip_id"]: t["left_behind"] for t in s["full_trucks"]}
    trucks: list[Truck] = []
    for r in rows:
        x = late.get(r["trip_id"])
        extra = {
            "left_behind": full.get(r["trip_id"], 0),
            "late_minutes": x["late_minutes"] if x else 0,
            "causes": x["causes"] if x else [],
        }
        trucks.append(r | extra)
    return trucks


def _figures(s: Summary, trucks: list[Truck]) -> Figures:
    # a truck still loading within its minutes of grace is neither on time nor late yet
    known = [t for t in trucks if t["departed_at"] is not None or t["late_minutes"]]
    return {
        "received": s["received"],
        "dispatched": s["dispatched"],
        "backlog": s["backlog"],
        "trucks": len(known),
        "on_time": sum(not t["late_minutes"] for t in known),
        "missed": sum(t["missed"] for t in trucks),
        "left_behind": sum(t["left_behind"] for t in trucks),
    }


def read(conn: psycopg.Connection[Any], as_of: datetime, lang: str = "th") -> Handover:
    """The shift running at, or ending at, `as_of`."""
    s = summary.end_of_shift(conn, as_of, lang)
    trucks = _trucks(conn, s)
    earlier = summary.end_of_shift(conn, as_of - timedelta(days=1), lang)
    return {
        "summary": s,
        "over": as_of >= s["shift_end"],
        "figures": _figures(s, trucks),
        "day_before": _figures(earlier, _trucks(conn, earlier)) if earlier["received"] else None,
        "trucks": trucks,
        "next_trucks": tools.trips_by_risk(conn, as_of, hours=NEXT_HOURS, limit=1000),
        "at_doors": desk.at_doors(conn, as_of),
    }
