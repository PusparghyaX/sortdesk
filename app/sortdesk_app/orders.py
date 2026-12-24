"""The three things a lead can order for one truck: sort its parcels first, hold it, or get an extra truck.

Each is a fixed sentence with what it should bring on top of the orders already confirmed, by the estimate the
desk shows afterwards (outcome.py), so that the two agree. The graph in
agent.py asks the lead before anything is queued, as it does for moving people.
"""

from collections.abc import Sequence
from datetime import datetime, timedelta
from typing import Any, Literal
from zoneinfo import ZoneInfo

import psycopg
from typing_extensions import TypedDict

from . import desk, outcome, tools
from .outcome import Moved, Ordered
from .tools import TripRisk

BANGKOK = ZoneInfo("Asia/Bangkok")
OrderKind = Literal["rush", "hold", "extra"]
HOLD_MINUTES = (10, 20, 30)
HOURS = 12  # how far ahead a truck can be asked about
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
    now: int  # parcels that stay behind with the orders confirmed so far
    rushed: int  # and when its parcels are sorted first as well
    held: dict[int, int]  # and when it is held this many minutes
    given: dict[str, int]  # what is ordered for it already: the kind, and the minutes of a hold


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


def _held_back(conn: psycopg.Connection[Any], as_of: datetime, trip_id: int, minutes: int) -> TripRisk | None:
    """A truck past its own cut-off that an order still keeps at the door."""
    for t in desk.loading_trucks(conn, as_of) if minutes else []:
        if t["trip_id"] == trip_id and t["cutoff"] + timedelta(minutes=minutes) > as_of:
            return {
                "trip_id": trip_id,
                "hub_en": t["hub_en"],
                "hub_th": t["hub_th"],
                "cutoff": t["cutoff"],
                "promised": t["promised"],
                "not_arrived": 0,
                "waiting_sort": t["unsorted"],
                "sorted": t["promised"] - t["unsorted"],
                "will_miss": t["unsorted"],
            }
    return None


def facts(
    conn: psycopg.Connection[Any],
    as_of: datetime,
    trip_id: int,
    kind: OrderKind,
    minutes: int,
    lang: str,
    ordered: Sequence[Ordered] = (),
    moved: Sequence[Moved] = (),
) -> OrderFacts:
    """`ordered` and `moved` are what is confirmed already; the new order is judged on top of it."""
    before = [o for o in ordered if o["at"] <= as_of]
    given = {o["kind"]: o["minutes"] for o in before if o["trip_id"] == trip_id}
    trips = tools.trips_by_risk(conn, as_of, hours=HOURS, limit=1000)
    truck = next((t for t in trips if t["trip_id"] == trip_id), None)
    truck = truck or _held_back(conn, as_of, trip_id, given.get("hold", 0))
    if truck is None:
        raise NoTruck
    floor = outcome.floor(conn, as_of, HOURS)
    plain = truck.get("will_miss")
    plain = truck["waiting_sort"] if plain is None else plain
    full = truck.get("on_time") == "full"

    def left(*more: Ordered) -> int:
        """What stays behind, as the page counts it (web/src/lib/outcome.ts)."""
        every = [*before, *more]
        if any(o["kind"] == "extra" and o["trip_id"] == trip_id for o in every):
            return 0
        if full:  # sorting faster does not make room
            return max(plain, truck.get("left_behind", 0))
        got = outcome.estimate(conn, as_of, every, list(moved), floor, only=trip_id)["trucks"]
        missed = got[0]["missed"] if got else plain
        return truck["waiting_sort"] if missed is None else missed

    def order(kind: OrderKind, minutes: int = 0) -> Ordered:
        return {"kind": kind, "trip_id": trip_id, "minutes": minutes, "at": as_of}

    now = left()
    lengths = sorted({*HOLD_MINUTES, minutes}) if kind == "hold" else []
    held = {m: left(order("hold", m)) for m in lengths}
    # sorted first since an earlier order: a new one changes nothing
    rushed = now if "rush" in given else left(order("rush"))
    with conn.cursor() as cur:
        cur.execute(WHERE_SQL, {"as_of": as_of, "trip": trip_id})
        places: list[Any] = cur.fetchall()
    return {
        "kind": kind,
        "minutes": minutes,
        "lang": lang,
        "truck": truck,
        "places": places,
        "per_min": floor["per_min"],
        "now": now,
        "rushed": rushed,
        "held": held,
        "given": given,
    }


class Choice(TypedDict):
    """An order the lead could give for a truck, and what it should bring."""

    kind: OrderKind
    minutes: int
    before: int
    after: int
    slows: int
    known: bool


def choices(
    conn: psycopg.Connection[Any],
    as_of: datetime,
    trip_id: int,
    ordered: Sequence[Ordered] = (),
    moved: Sequence[Moved] = (),
) -> list[Choice]:
    """The orders that get more of this truck's parcels away than those given for it do, the one that helps most
    first. An extra truck always would, so it comes last unless the truck is too small, where nothing else helps."""
    f = facts(conn, as_of, trip_id, "hold", HOLD_MINUTES[1], "th", ordered, moved)
    found: list[Choice] = []
    kinds: tuple[OrderKind, ...] = ("rush", "hold", "extra")
    for kind in kinds:
        if kind in f["given"] or "extra" in f["given"]:
            continue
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


def cancel_text(
    conn: psycopg.Connection[Any], as_of: datetime, trip_id: int, kind: OrderKind, minutes: int, at: datetime, lang: str
) -> str:
    """What the team is told when an order for a truck is called off."""
    with conn.cursor() as cur:
        cur.execute("select hub_th, hub_en, cutoff from kpi.truck where trip_id = %s", (trip_id,))
        truck: Any = cur.fetchone()
    if truck is None:
        raise NoTruck
    cut, gone = _hhmm(truck["cutoff"]), truck["cutoff"] <= as_of
    if lang == "en":
        said = f"(ordered at {_hhmm(at)})"
        text = {
            "rush": f"no need to sort the {truck['hub_en']} {cut} truck's parcels first any more {said}",
            "hold": f"please do not hold the {truck['hub_en']} {cut} truck {minutes} minutes any more {said}, "
            + ("it can leave now" if gone else f"the cut-off is {cut} again"),
            "extra": f"the extra truck to {truck['hub_en']} after the {cut} cut-off is not needed any more {said}",
        }[kind]
        return f"At {_hhmm(as_of)} {text}"
    said = f"ที่สั่งไว้ตอน {_hhmm(at)}"
    text = {
        "rush": f"ขอยกเลิกการเร่งคัดของรถ{truck['hub_th']} รอบ {cut} {said} คัดตามคิวปกติได้เลย",
        "hold": f"ขอยกเลิกการให้รถ{truck['hub_th']} รอบ {cut} รอเพิ่ม {minutes} นาที {said} "
        + ("ให้รถออกได้เลย" if gone else f"ตัดรอบ {cut} ตามเดิม"),
        "extra": f"ขอยกเลิกรถเสริมไป{truck['hub_th']} หลังรอบ {cut} {said}",
    }[kind]
    return f"ณ {_hhmm(as_of)} {text}"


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
    leaves = cut + timedelta(minutes=f["given"].get("hold", 0))  # with the hold it has already
    left = max(0.0, (leaves - as_of) / timedelta(minutes=1))
    hub = truck["hub_en"] if en else truck["hub_th"]
    before, after, slows = f["now"], f["now"], 0
    known = kind == "extra" or f["per_min"] > 0
    if kind == "rush":
        # only what is off the inbound trucks can jump the line; the rest has to be unloaded first
        on_floor = sum(p["parcels"] for p in f["places"] if p["on_floor"])
        first = min(on_floor, int(f["per_min"] * left))
        after = min(before, f["rushed"])
        slows = round(first / f["per_min"]) if f["per_min"] else 0
        where = _where(f["places"], en)
        ask = (
            f"please sort the {hub} truck's parcels first, cut-off {_hhmm(leaves)}: {waiting:,} still to sort"
            if en
            else f"ขอเร่งคัดของรถ{hub} รอบ {_hhmm(leaves)} ก่อนคันอื่น ยังรอคัด {waiting:,} ชิ้น"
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
            reason = f"ของจะทันเพิ่มราว {before - after:,} ชิ้น" if known else f"เพราะเครื่องคัดแยกหยุดอยู่ ยังรอคัด {waiting:,} ชิ้น"
            ask = f"ขอให้รถ{hub} รอบ {_hhmm(cut)} รอเพิ่ม {f['minutes']} นาที ตัดรอบใหม่ {new} {reason}"
    else:
        after = 0
        ask = (
            f"please send an extra truck to {hub} after the {_hhmm(leaves)} cut-off, for about {before:,} parcels"
            if en
            else f"ขอรถเสริมไป{hub} หลังรอบ {_hhmm(leaves)} สำหรับของที่ไปกับคันนี้ไม่ได้ราว {before:,} ชิ้น"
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
