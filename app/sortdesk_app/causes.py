"""Why a truck's parcels are still waiting: what went wrong on the floor while they waited.

A cause is only named when the data the agent may read shows it, and only for a truck whose
own parcels were held up while it lasted. `evals/causes.py` checks these rules against the
simulator's answer key, which this module (and the agent's role) cannot read.
"""

from collections import defaultdict
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import psycopg
from typing_extensions import TypedDict

from .planner import shift_end

BANGKOK = ZoneInfo("Asia/Bangkok")
# A cause is named when it holds up at least this share of the truck's late parcels, and at least MIN_PARCELS.
MIN_SHARE, MIN_PARCELS = 0.1, 5
MIN_STOP = timedelta(minutes=10)  # shorter stops are part of a normal day
LATE_TRUCK = timedelta(minutes=45)  # an inbound truck this far behind its plan is late, not just in traffic
SHORT_SHARE = 0.75  # fewer than this share of the planned people is short-staffed
OVER_PLAN = 1.35  # this many times the forecast is more than the plan can absorb
VOLUME_HOURS = 6  # the forecast is compared over at least this many hours
LOOK_BACK = timedelta(hours=12)


class Cause(TypedDict):
    code: str  # sorter_down, sorter_slow, short_staffed, over_plan, late_inbound, rework, truck_full
    parcels: int  # of this truck's parcels not sorted yet, how many it held up; truck_full: how many will not fit
    facts: dict[str, Any]  # the numbers that show it, for the answer to quote
    source: str


# This truck's parcels that are not sorted yet, by where they are and by the inbound truck they came on.
HELD_SQL = """
select pp.promised_trip_id as trip_id, pp.inbound_trip_id,
    min(pp.arrived_at) as first_in,
    count(*) filter (where pp.arrived_at > %(as_of)s)::int as on_the_way,
    count(*) filter (where pp.arrived_at <= %(as_of)s and pp.exception_at <= %(as_of)s)::int as rework,
    count(*) filter (
        where pp.arrived_at <= %(as_of)s and (pp.unloaded_at is null or pp.unloaded_at > %(as_of)s)
    )::int as unload,
    count(*) filter (
        where pp.unloaded_at <= %(as_of)s and not pp.is_large and (pp.inducted_at is null or pp.inducted_at > %(as_of)s)
    )::int as induct
from kpi.parcel_progress pp
where pp.promised_trip_id = any(%(trips)s)
  and (pp.arrived_at > %(as_of)s or (
      case when pp.exception_at <= %(as_of)s
          then pp.sorted_at > pp.exception_at and pp.sorted_at <= %(as_of)s
          else pp.first_sorted_at <= %(as_of)s
      end) is not true)
group by 1, 2
"""

# A truck that has not arrived by `as_of` is only known to be overdue; its arrival time stays out.
LATE_INBOUND_SQL = """
select trip_id, planned_arrival, case when actual_arrival <= %(as_of)s then actual_arrival end as arrived_at
from kpi.inbound_truck
where trip_id = any(%(inbound)s)
  and least(actual_arrival, %(as_of)s) - planned_arrival >= %(late)s
"""

STOPS_SQL = """
select state, start_ts as start, case when end_ts <= %(as_of)s then end_ts end as "end"
from kpi.sorter_outage
where start_ts < %(as_of)s and end_ts > %(since)s and least(end_ts, %(as_of)s) - start_ts >= %(min_stop)s
order by start_ts
"""

# The shifts that touch the look-back, with the most people who were there together by `as_of`.
STAFF_SQL = """
select p.role, p.until_ts, p.planned_heads as planned, count(s.role)::int as present
from kpi.planned_staff p
left join kpi.staff_on_shift s on s.role = p.role and s.until_ts = p.until_ts and s.from_ts <= %(as_of)s
where p.role in ('unload', 'induct') and p.until_ts > %(since)s and p.until_ts - interval '8 hours' < %(as_of)s
group by p.role, p.until_ts, p.planned_heads
"""

# Parcels in against the forecast, by hour; the hour `as_of` falls in counts for the part that has gone.
VOLUME_SQL = """
select v.forecast_hour as hour,
    v.parcels * extract(epoch from least(%(as_of)s, v.forecast_hour + interval '1 hour') - v.forecast_hour) / 3600
        as forecast,
    (select count(*) from kpi.parcel_progress pp
     where pp.arrived_at >= v.forecast_hour and pp.arrived_at < v.forecast_hour + interval '1 hour'
       and pp.arrived_at <= %(as_of)s)::int as received
from kpi.volume_plan v
where v.forecast_hour >= date_trunc('hour', %(since)s::timestamptz) and v.forecast_hour < %(as_of)s
order by 1
"""


class _Floor(TypedDict):
    stops: list[Any]
    staff: list[Any]
    volume: list[Any]
    late: dict[int, Any]
    moved: dict[str, int]  # people the lead moved into a role this shift, less those moved out of it


def _hhmm(ts: datetime) -> str:
    return ts.astimezone(BANGKOK).strftime("%H:%M")


def _rows(conn: psycopg.Connection[Any], sql: str, args: dict[str, Any]) -> list[Any]:
    with conn.cursor() as cur:
        cur.execute(sql, args)
        return list(cur.fetchall())


def _queue_causes(first_in: datetime, unload: int, induct: int, floor: _Floor, as_of: datetime) -> list[Cause]:
    """What slowed the line between this truck's first waiting parcel coming in and `as_of`."""
    found: list[Cause] = []
    for state in ("down", "slow"):
        during = [s for s in floor["stops"] if s["state"] == state and (s["end"] or as_of) > first_in]
        if during and unload + induct:
            last = during[-1]
            minutes = sum((((s["end"] or as_of) - s["start"]) for s in during), timedelta(0)) / timedelta(minutes=1)
            facts = {"from": _hhmm(last["start"]), "to": last["end"] and _hhmm(last["end"]), "minutes": round(minutes)}
            found.append(_cause(f"sorter_{state}", unload + induct, facts, "kpi.sorter_outage"))
    for role, held in (("unload", unload), ("induct", unload + induct)):
        short = [
            s for s in floor["staff"]
            if s["role"] == role and s["until_ts"] > first_in and s["present"] < SHORT_SHARE * s["planned"]
        ]  # fmt: skip
        if short and held:
            worst = min(short, key=lambda s: s["present"] / s["planned"])
            facts = {"role": role, "present": worst["present"], "planned": worst["planned"]}
            if worst["until_ts"] != shift_end(as_of):  # the shift that let the queue grow is over
                facts["shift"] = _hhmm(worst["until_ts"] - timedelta(hours=8))
            # what queued up did so before the move, so it stays the cause, but the floor has other people now
            if worst["until_ts"] == shift_end(as_of) and floor["moved"].get(role):
                facts["moved"] = floor["moved"][role]
            found.append(_cause("short_staffed", held, facts, "kpi.staff_on_shift, kpi.planned_staff"))
    since = min(first_in, as_of - timedelta(hours=VOLUME_HOURS))
    hours = [v for v in floor["volume"] if v["hour"] + timedelta(hours=1) > since]
    received, forecast = sum(v["received"] for v in hours), float(sum(v["forecast"] for v in hours))
    if unload + induct and forecast and received >= OVER_PLAN * forecast:
        facts = {"since": _hhmm(hours[0]["hour"]), "received": received, "forecast": round(forecast)}
        found.append(_cause("over_plan", unload + induct, facts, "kpi.parcel_progress, kpi.volume_plan"))
    return found


def _cause(code: str, parcels: int, facts: dict[str, Any], source: str) -> Cause:
    return {"code": code, "parcels": parcels, "facts": facts, "source": source}


def _truck_causes(held: list[Any], floor: _Floor, as_of: datetime) -> list[Cause]:
    total = {k: sum(h[k] for h in held) for k in ("on_the_way", "rework", "unload", "induct")}
    found: list[Cause] = []
    late = [h for h in held if h["inbound_trip_id"] in floor["late"]]
    if late:
        parcels = sum(h["on_the_way"] + h["rework"] + h["unload"] + h["induct"] for h in late)
        trucks = [floor["late"][h["inbound_trip_id"]] for h in late]
        worst = max((t["arrived_at"] or as_of) - t["planned_arrival"] for t in trucks)
        facts = {"trucks": len(late), "minutes": int(worst / timedelta(minutes=1))}
        found.append(_cause("late_inbound", parcels, facts, "kpi.inbound_truck"))
    if total["rework"]:
        found.append(_cause("rework", total["rework"], {}, "kpi.parcel_progress"))
    # parcels off a late truck wait because of that truck; the line is judged on the others
    here = [h for h in held if h["unload"] + h["induct"] and h["inbound_trip_id"] not in floor["late"]]
    if here:
        unload, induct = sum(h["unload"] for h in here), sum(h["induct"] for h in here)
        found += _queue_causes(min(h["first_in"] for h in here), unload, induct, floor, as_of)
    enough = max(MIN_PARCELS, MIN_SHARE * sum(total.values()))
    # they often hold up the same parcels; then a stop that is over comes after what is still going on
    told = [c for c in found if c["parcels"] >= enough]
    return sorted(told, key=lambda c: (-c["parcels"], bool(c["facts"].get("to"))))


def causes_for(
    conn: psycopg.Connection[Any], as_of: datetime, trip_ids: list[int], moved: dict[str, int] | None = None
) -> dict[int, list[Cause]]:
    """For each truck, what is holding up its unsorted parcels at `as_of`, the most parcels first.

    Empty when nothing the agent can read explains it: parcels may simply be waiting their turn.
    `moved` is the confirmed moves of the shift running at `as_of`, as people gained or lost per role.
    """
    if as_of.tzinfo is None:
        raise ValueError("as_of needs a time zone")
    if not trip_ids:
        return {}
    args: dict[str, Any] = {"as_of": as_of, "trips": trip_ids, "since": as_of - LOOK_BACK}
    held = defaultdict(list)
    for row in _rows(conn, HELD_SQL, args):
        held[row["trip_id"]].append(row)
    inbound = list({r["inbound_trip_id"] for rows in held.values() for r in rows})
    late = _rows(conn, LATE_INBOUND_SQL, args | {"inbound": inbound, "late": LATE_TRUCK})
    floor: _Floor = {
        "stops": _rows(conn, STOPS_SQL, args | {"min_stop": MIN_STOP}),
        "staff": _rows(conn, STAFF_SQL, args),
        "volume": _rows(conn, VOLUME_SQL, args),
        "late": {r["trip_id"]: r for r in late},
        "moved": moved or {},
    }
    return {t: _truck_causes(held[t], floor, as_of) if t in held else [] for t in trip_ids}


def truck_full(capacity: int, left_behind: int) -> Cause:
    """The truck holds less than what is there for its destination (tools.truck_space)."""
    facts = {"capacity": capacity, "left_behind": left_behind}
    return _cause("truck_full", left_behind, facts, "kpi.truck, kpi.parcel_progress")


ROLE = {"th": {"unload": "ขนลง", "induct": "ป้อนสายพาน"}, "en": {"unload": "unloading", "induct": "induct"}}


# the shifts by when they start, as on the page
SHIFTS = {
    "th": {"07:00": "กะเช้า", "15:00": "กะบ่าย", "23:00": "กะดึก"},
    "en": {"07:00": "morning", "15:00": "afternoon", "23:00": "night"},
}


def bottleneck(conn: psycopg.Connection[Any], as_of: datetime, trip_id: int) -> tuple[str, int] | None:
    """Where most of a truck's unsorted parcels are, for one that no cause explains: (stage, parcels)."""
    rows = _rows(conn, HELD_SQL, {"as_of": as_of, "trips": [trip_id]})
    at = {k: sum(r[k] for r in rows) for k in ("on_the_way", "unload", "induct", "rework")}
    stage = max(at, key=lambda k: at[k])
    return (stage, at[stage]) if at[stage] else None


HELD_AT = {
    "th": {
        "on_the_way": "ของ {0:,} ชิ้นยังมาไม่ถึงศูนย์",
        "unload": "ของ {0:,} ชิ้นยังอยู่บนรถเข้า รอขนลง",
        "induct": "ของ {0:,} ชิ้นขนลงแล้ว รอป้อนเข้าเครื่องคัดแยก",
        "rework": "ของ {0:,} ชิ้นต้องอ่านป้ายหรือคัดใหม่",
    },
    "en": {
        "on_the_way": "{0:,} of them have not reached the hub yet",
        "unload": "{0:,} of them are still on inbound trucks, waiting to be unloaded",
        "induct": "{0:,} of them are unloaded and wait to go on the sorter",
        "rework": "{0:,} of them have to be read or sorted again",
    },
}


def moved_words(moved: int, lang: str) -> str:
    """What the confirmed moves did to a role, to follow how many came in; empty when they left it as it was."""
    if not moved:
        return ""
    if lang == "en":
        return f" ({abs(moved)} moved {'in' if moved > 0 else 'out'} since)"
    return f" (ย้าย{'มาเพิ่ม' if moved > 0 else 'ออก'}แล้ว {abs(moved)} คน)"


def words(cause: Cause, lang: str) -> str:
    """The cause in a few words, with the numbers that show it."""
    f, th = cause["facts"], lang != "en"
    match cause["code"]:
        case "sorter_down" | "sorter_slow" as code:
            stopped = code == "sorter_down"
            if th:
                until = f"ถึง {f['to']}" if f["to"] else "และยังไม่กลับมาปกติ"
                return f"เครื่องคัดแยก{'หยุด' if stopped else 'เดินช้า'}ตั้งแต่ {f['from']} {until}"
            until = f"until {f['to']}" if f["to"] else "and has not recovered yet"
            return f"the sorter {'stopped' if stopped else 'ran slow'} from {f['from']} {until}"
        case "short_staffed":
            role = ROLE["th" if th else "en"][f["role"]]
            since = moved_words(f.get("moved", 0), lang)
            shift = SHIFTS["th" if th else "en"].get(f.get("shift", ""), "")
            if th:
                return f"{shift}คน{role}มา {f['present']} จาก {f['planned']} คนตามแผน{since}"
            earlier = f" in the {shift} shift" if shift else ""
            return f"{f['present']} of the {f['planned']} people planned for {role}{earlier} came in{since}"
        case "over_plan":
            if th:
                return f"ของเข้าตั้งแต่ {f['since']} {f['received']:,} ชิ้น มากกว่าแผนที่ {f['forecast']:,} ชิ้น"
            return f"{f['received']:,} parcels came in since {f['since']} against a plan of {f['forecast']:,}"
        case "late_inbound":
            if th:
                return f"รถเข้า {f['trucks']} คันมาช้ากว่าแผน ช้าสุด {f['minutes']} นาที"
            inbound = "1 inbound truck" if f["trucks"] == 1 else f"{f['trucks']} inbound trucks"
            return f"{inbound} came late, by up to {f['minutes']} minutes"
        case "truck_full":
            holds, left = f"{f['capacity']:,}", f"{f['left_behind']:,}"
            if th:
                return f"รถเต็ม จุได้ {holds} ชิ้น ของที่คัดทันยังขึ้นไม่ได้อีกราว {left} ชิ้น"
            return f"the truck is full: it holds {holds} and about {left} sorted parcels will not fit"
        case _:
            if th:
                return f"มีของ {cause['parcels']:,} ชิ้นที่ต้องอ่านป้ายหรือคัดใหม่"
            return f"{cause['parcels']:,} parcels have to be read or sorted again"
