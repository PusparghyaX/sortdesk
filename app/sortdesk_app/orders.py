"""The three things a lead can order for one truck: sort its parcels first, hold it, or get an extra truck.

Each is a fixed sentence with what it should bring, worked out from the queue at `as_of`. The graph in
agent.py asks the lead before anything is queued, as it does for moving people.
"""

from datetime import datetime, timedelta
from typing import Any, Literal
from zoneinfo import ZoneInfo

import psycopg
from typing_extensions import TypedDict

from . import tools
from .tools import Pace, TripRisk

BANGKOK = ZoneInfo("Asia/Bangkok")
OrderKind = Literal["rush", "hold", "extra"]
HOLD_MINUTES = (10, 20, 30)
SOURCE = "kpi.truck, kpi.parcel_progress, kpi.inbound_truck, kpi.sorter_outage"

# Where a truck's waiting parcels are: still on an inbound truck, or on the floor.
WHERE_SQL = """
select case when pp.unloaded_at <= %(as_of)s then null else it.dock end as dock,
    case when pp.unloaded_at <= %(as_of)s then null else it.origin_code end as origin,
    coalesce(pp.unloaded_at <= %(as_of)s, false) as on_floor,
    count(*)::int as parcels
from kpi.parcel_progress pp
join kpi.inbound_truck it on it.trip_id = pp.inbound_trip_id
where pp.promised_trip_id = %(trip)s and pp.arrived_at <= %(as_of)s
  and (case when pp.exception_at <= %(as_of)s
            then pp.sorted_at > pp.exception_at and pp.sorted_at <= %(as_of)s
            else pp.first_sorted_at <= %(as_of)s
       end) is not true
group by 1, 2, 3
order by parcels desc, dock
"""


class Place(TypedDict):
    dock: str | None
    origin: str | None
    on_floor: bool
    parcels: int


class OrderFacts(TypedDict):
    """What the floor says about the truck, read before the order is worded."""

    kind: OrderKind
    minutes: int  # of a hold
    lang: str
    truck: TripRisk
    places: list[Place]
    per_min: float
    held: dict[int, int]  # parcels still missing it when it is held this many minutes


class Order(TypedDict):
    as_of: str
    kind: OrderKind
    trip_id: int
    hub_th: str
    hub_en: str
    cutoff: str
    minutes: int
    before: int  # parcels that stay behind if nothing is done, and with the order
    after: int
    known: bool  # false while the sorter is stopped: nobody can say what it brings
    options: dict[int, int]  # of a hold: what stays behind for each length on offer
    places: list[Place]
    slows: int  # minutes the other trucks' parcels wait longer, for sorting these first
    text: str
    source: str


class NoTruck(Exception):
    """The truck has passed its cut-off, or never was."""


def facts(
    conn: psycopg.Connection[Any], as_of: datetime, trip_id: int, kind: OrderKind, minutes: int, lang: str
) -> OrderFacts:
    trips = tools.trips_by_risk(conn, as_of, hours=12, limit=1000)
    truck = next((t for t in trips if t["trip_id"] == trip_id), None)
    if truck is None:
        raise NoTruck
    pace: Pace = tools.sort_pace(conn, as_of, tools.shift_start(as_of))
    held: dict[int, int] = {}
    if kind == "hold":
        for m in sorted({*HOLD_MINUTES, minutes}):
            later: TripRisk = {**truck, "cutoff": truck["cutoff"] + timedelta(minutes=m)}
            held[m] = tools.will_miss(conn, as_of, [later], pace).get(
                trip_id, truck["waiting_sort"] if pace["down"] else 0
            )
    with conn.cursor() as cur:
        cur.execute(WHERE_SQL, {"as_of": as_of, "trip": trip_id})
        places: list[Any] = cur.fetchall()
    return {
        "kind": kind,
        "minutes": minutes,
        "lang": lang,
        "truck": truck,
        "places": places,
        "per_min": 0.0 if pace["down"] else pace["per_min"],
        "held": held,
    }


class Choice(TypedDict):
    """An order the lead could give for a truck, and what it should bring."""

    kind: OrderKind
    minutes: int
    before: int
    after: int
    slows: int
    known: bool


def choices(conn: psycopg.Connection[Any], as_of: datetime, trip_id: int) -> list[Choice]:
    """The orders that get more of this truck's parcels away, the one that helps most first. An extra truck
    always would, so it comes last unless the truck is too small, where nothing else helps."""
    f = facts(conn, as_of, trip_id, "hold", HOLD_MINUTES[1], "th")
    found: list[Choice] = []
    kinds: tuple[OrderKind, ...] = ("rush", "hold", "extra")
    for kind in kinds:
        o, _ = compose(as_of, {**f, "kind": kind})
        if o["after"] < o["before"] or (kind == "hold" and not o["known"]):
            found.append(
                {
                    "kind": kind,
                    "minutes": o["minutes"],
                    "before": o["before"],
                    "after": o["after"],
                    "slows": o["slows"],
                    "known": o["known"],
                }
            )
    full = f["truck"].get("on_time") == "full"
    return sorted(found, key=lambda c: ((c["kind"] == "extra") != full, c["after"] - c["before"]))


def _hhmm(ts: datetime) -> str:
    return ts.astimezone(BANGKOK).strftime("%H:%M")


def _where(places: list[Place], en: bool) -> str:
    """The three biggest places to look for the parcels."""
    said = []
    floor = sum(p["parcels"] for p in places if p["on_floor"])
    if floor:
        said.append(f"{floor:,} on the floor" if en else f"อยู่บนพื้น {floor:,} ชิ้น")
    for p in [p for p in places if not p["on_floor"]][: 3 - len(said)]:
        door = "".join(c for c in p["dock"] or "" if c.isdigit()).lstrip("0")
        if en:
            said.append(f"{p['parcels']:,} on {p['origin']}" + (f" at door {door}" if door else ""))
        else:
            at = f" ประตู {door}" if door else ""
            said.append(f"ยังไม่ลงจากรถ {p['origin']}{at} อีก {p['parcels']:,} ชิ้น")
    return ", ".join(said)


def compose(as_of: datetime, f: OrderFacts) -> tuple[Order, str]:
    """The order as the page shows it, and the message to send."""
    truck, en, kind = f["truck"], f["lang"] == "en", f["kind"]
    waiting, cut = truck["waiting_sort"], truck["cutoff"]
    missing = truck.get("will_miss")
    missing = waiting if missing is None else missing
    over = truck.get("left_behind", 0)
    left = max(0.0, (cut - as_of) / timedelta(minutes=1))
    hub = truck["hub_en"] if en else truck["hub_th"]
    before, after, slows = missing, missing, 0
    known = kind == "extra" or f["per_min"] > 0
    if kind == "rush":
        # only what is off the inbound trucks can jump the line; the rest has to be unloaded first
        on_floor = sum(p["parcels"] for p in f["places"] if p["on_floor"])
        first = min(on_floor, int(f["per_min"] * left))
        after = min(missing, waiting - first)
        slows = round(first / f["per_min"]) if f["per_min"] else 0
        where = _where(f["places"], en)
        ask = (
            f"please sort the {hub} truck's parcels first, cut-off {_hhmm(cut)}: {waiting:,} still to sort"
            if en
            else f"ขอเร่งคัดของรถไป{hub} ตัดรอบ {_hhmm(cut)} ก่อนเที่ยวอื่น ยังรอคัด {waiting:,} ชิ้น"
        ) + (f" ({where})" if where else "")
    elif kind == "hold":
        after = f["held"][f["minutes"]]
        new = _hhmm(cut + timedelta(minutes=f["minutes"]))
        if en:
            reason = (
                f"so that {before - after:,} more parcels make it"
                if known
                else f"the sorter is down with {waiting:,} parcels still to sort"
            )
            ask = f"please hold the {hub} truck {f['minutes']} minutes, cut-off {_hhmm(cut)} moves to {new}, {reason}"
        else:
            reason = (
                f"เพื่อให้ของทันรถเพิ่ม {before - after:,} ชิ้น" if known else f"เพราะเครื่องคัดแยกหยุดอยู่ ยังรอคัด {waiting:,} ชิ้น"
            )
            ask = f"ขอเลื่อนรถไป{hub} ออกไป {f['minutes']} นาที จากตัดรอบ {_hhmm(cut)} เป็น {new} {reason}"
    else:
        before, after = max(missing, over), 0
        ask = (
            f"please send an extra truck to {hub} after the {_hhmm(cut)} cut-off, for about {before:,} parcels"
            if en
            else f"ขอรถเสริมไป{hub} หลังรอบ {_hhmm(cut)} สำหรับของที่ไปกับเที่ยวนี้ไม่ได้ราว {before:,} ชิ้น"
        )
    order: Order = {
        "as_of": as_of.astimezone(BANGKOK).isoformat(),
        "kind": kind,
        "trip_id": truck["trip_id"],
        "hub_th": truck["hub_th"],
        "hub_en": truck["hub_en"],
        "cutoff": cut.astimezone(BANGKOK).isoformat(),
        "minutes": f["minutes"] if kind == "hold" else 0,
        "before": before,
        "after": after,
        "known": known,
        "options": f["held"],
        "places": f["places"],
        "slows": slows,
        "text": ask,
        "source": SOURCE,
    }
    return order, f"At {_hhmm(as_of)} {ask}" if en else f"ณ {_hhmm(as_of)} {ask}"
