"""End-of-shift summary: parcels in and out, backlog, late and full trucks with causes, confirmed moves.

Every number is read from a `kpi` table with the same `as_of` rule as the agent tools, and
the text is built from those numbers without a model, so a number cannot drift from its table.
"""

from datetime import datetime, timedelta
from typing import Any

import psycopg
from typing_extensions import TypedDict

from . import tools
from .agent import BANGKOK, ROLE_EN, ROLE_TH, list_moves
from .causes import moved_words
from .planner import Move, after_moves, shift_end
from .tools import LATE_AFTER_MIN

CAUSE_WINDOW_H = 3  # the sorter is checked this long before the truck's cut-off (as in the 3 h look-ahead)
ROLES_TH = ROLE_TH | {"load": "ขึ้นรถ"}
ROLES = {"th": ROLES_TH, "en": ROLE_EN | {"load": "loading"}}
NEARLY_FULL = 0.9  # from this share of its capacity on, loading takes long enough to hold a truck up
LEAST_STOP_MIN = 5  # a sorter stop shorter than this holds no truck up
SHOWN_FULL = 5  # full trucks named in the text, the ones that left most behind

FLOW_SQL = """
select
    count(*) filter (where arrived_at > %(start)s and arrived_at <= %(as_of)s)::int as received,
    count(*) filter (where departed_at > %(start)s and departed_at <= %(as_of)s)::int as dispatched,
    -- same 48 h window as the stage queues; older parcels without a departure are data gaps
    count(*) filter (
        where arrived_at <= %(as_of)s and arrived_at > %(as_of)s - interval '48 hours'
          and (departed_at is null or departed_at > %(as_of)s)
    )::int as backlog,
    count(*) filter (
        where arrived_at <= %(as_of)s and arrived_at > %(as_of)s - interval '48 hours'
          and (departed_at is null or departed_at > %(as_of)s)
          -- as known by now: a mis-sort found later still counts as sorted (tools.BOARD_WAITING_SQL)
          and case when exception_at is null or exception_at > %(as_of)s then first_sorted_at
                   when sorted_at > exception_at then sorted_at end <= %(as_of)s
    )::int as ready
from kpi.parcel_progress
"""

# Same sorted / waiting rule as tools.TRIPS_AT_RISK_SQL, taken at each truck's own cut-off.
LATE_SQL = """
select
    t.trip_id, t.hub_th, t.hub_en, t.cutoff, t.planned_departure,
    case when t.departed_at <= %(as_of)s then t.departed_at end as departed_at,
    floor(extract(epoch from
        coalesce(case when t.departed_at <= %(as_of)s then t.departed_at end, %(as_of)s) - t.planned_departure
    ) / 60)::int as late_minutes,
    w.waiting_sort, w.not_arrived, w.still_here,
    o.down_minutes, o.slow_minutes
from kpi.truck t
cross join lateral (
    select
        count(*) filter (
            where pp.arrived_at <= t.cutoff and (
                case when pp.exception_at <= t.cutoff
                    then pp.sorted_at > pp.exception_at and pp.sorted_at <= t.cutoff
                    else pp.first_sorted_at <= t.cutoff
                end
            ) is not true
        )::int as waiting_sort,
        count(*) filter (where pp.arrived_at > t.cutoff)::int as not_arrived,
        count(*) filter (
            where pp.arrived_at <= %(as_of)s and (pp.departed_at is null or pp.departed_at > %(as_of)s)
        )::int as still_here
    from kpi.parcel_progress pp
    where pp.promised_trip_id = t.trip_id
) w
cross join lateral (
    select
        coalesce(sum(m) filter (where state = 'down'), 0)::int as down_minutes,
        coalesce(sum(m) filter (where state = 'slow'), 0)::int as slow_minutes
    from (
        select state, floor(extract(epoch from
            least(end_ts, t.cutoff) - greatest(start_ts, t.cutoff - make_interval(hours => %(window)s))) / 60) as m
        from kpi.sorter_outage
        where start_ts < t.cutoff and end_ts > t.cutoff - make_interval(hours => %(window)s)
    ) x
) o
-- it left in this shift, or it should have left by now and has not: each truck that left is told of once
where (t.departed_at > %(start)s and t.departed_at <= %(as_of)s
       or t.planned_departure > %(start)s - interval '8 hours' and t.planned_departure <= %(as_of)s
          and (t.departed_at is null or t.departed_at > %(as_of)s))
  and coalesce(case when t.departed_at <= %(as_of)s then t.departed_at end, %(as_of)s)
      > t.planned_departure + make_interval(mins => %(late_after)s)
order by t.planned_departure
"""

LOADS_SQL = """
select t.trip_id, count(*)::int as loaded, t.capacity
from kpi.truck t
join kpi.parcel_progress pp on pp.departed_trip_id = t.trip_id
where t.departed_at > %(start)s and pp.departed_at > %(start)s and pp.departed_at <= %(as_of)s
group by t.trip_id, t.capacity
"""

# Trucks that left in the shift without parcels promised to them that were sorted by their cut-off. Parcels
# promised to a later truck may stay too, and are not counted: they still leave on time. A truck counts from
# FULL_LEAST parcels on, as on the desk; fewer are stragglers.
FULL_SQL = """
select t.trip_id, t.hub_th as destination, t.hub_en as destination_en, t.departed_at, t.capacity,
    count(*)::int as left_behind
from kpi.truck t
join kpi.parcel_progress pp on pp.promised_trip_id = t.trip_id
where t.departed_at > %(start)s and t.departed_at <= %(as_of)s
  and case when pp.exception_at <= t.cutoff
          then pp.sorted_at > pp.exception_at and pp.sorted_at <= t.cutoff
          else pp.first_sorted_at <= t.cutoff
      end
  and pp.departed_trip_id is distinct from t.trip_id
  and (pp.departed_at is null or pp.departed_at > t.departed_at)
group by 1, 2, 3, 4, 5
having count(*) >= %(least)s
order by 6 desc, 4
"""

STAFF_GAP_SQL = """
select p.role, p.planned_heads, count(s.role)::int as present
from kpi.planned_staff p
left join kpi.staff_on_shift s on s.role = p.role and s.until_ts = p.until_ts and s.from_ts <= %(as_of)s
where p.until_ts = %(end)s
group by p.role, p.planned_heads
"""


class Cause(TypedDict):
    text: str
    source: str


class LateTruck(TypedDict):
    trip_id: int
    destination: str
    destination_en: str
    planned_departure: datetime
    departed_at: datetime | None
    late_minutes: int
    still_here: int  # parcels promised to it that have not left the hub, on it or on another truck
    causes: list[Cause]


class FullTruck(TypedDict):
    trip_id: int
    destination: str
    destination_en: str
    departed_at: datetime
    capacity: int
    left_behind: int


class Summary(TypedDict):
    shift_start: datetime
    shift_end: datetime
    as_of: datetime
    received: int
    dispatched: int
    backlog: int
    ready: int  # of the backlog, sorted and waiting for its truck
    queues: dict[str, int]
    staffing_gaps: list[str]
    late_trucks: list[LateTruck]
    full_trucks: list[FullTruck]  # left without sorted parcels that were promised to them, the most left behind first
    moves: list[Move]
    confirmations: int
    text: str
    sources: list[str]
    simulated: bool


def shift_period(as_of: datetime) -> tuple[datetime, datetime]:
    """The shift the lead is summarising: the one running at `as_of`, or the one that just ended at its end."""
    end = shift_end(as_of - timedelta(microseconds=1))
    return end - timedelta(hours=8), end


def _causes(row: dict[str, Any], load: tuple[int, int] | None, lang: str) -> list[Cause]:
    causes: list[Cause] = []
    if load and load[0] >= NEARLY_FULL * load[1]:
        took, holds = f"{load[0]:,}", f"{load[1]:,}"
        text = f"Packed with {took} of the {holds} parcels it holds, so loading took longer"
        causes.append(
            {
                "text": text if lang == "en" else f"รถแน่น ขึ้นของ {took} จากที่จุได้ {holds} ชิ้น จึงใช้เวลาขึ้นของนาน",
                "source": "kpi.truck, kpi.parcel_progress",
            }
        )
    en, down, slow = lang == "en", row["down_minutes"], row["slow_minutes"]
    if down + slow >= LEAST_STOP_MIN:
        if en:
            parts = [f"stopped for {down} min" if down else "", f"ran slow for {slow} min" if slow else ""]
            text = f"The sorter {' and '.join(p for p in parts if p)} in the {CAUSE_WINDOW_H} h before the cut-off"
        else:
            parts = [f"หยุด {down} นาที" if down else "", f"ช้า {slow} นาที" if slow else ""]
            text = f"เครื่องคัดแยก{' และ '.join(p for p in parts if p)}ใน {CAUSE_WINDOW_H} ชม.ก่อนตัดรอบ"
        causes.append({"text": text, "source": "kpi.sorter_outage"})
    if n := row["waiting_sort"]:
        text = f"{n:,} parcels still to sort at the cut-off" if en else f"ตอนตัดรอบยังมีพัสดุรอคัด {n:,} ชิ้น"
        causes.append({"text": text, "source": "kpi.parcel_progress"})
    if n := row["not_arrived"]:
        text = f"{n:,} promised parcels had not arrived by the cut-off"
        causes.append(
            {
                "text": text if en else f"พัสดุที่รับปากไว้ยังมาไม่ถึงตอนตัดรอบ {n:,} ชิ้น",
                "source": "kpi.parcel_progress",
            }
        )
    return causes


def _staff_gaps(
    conn: psycopg.Connection[Any], end: datetime, as_of: datetime, moves: list[Move], lang: str
) -> list[str]:
    """The roles fewer people came in for than planned, each with how many the lead moved there or away since."""
    moved = after_moves({}, moves)
    with conn.cursor() as cur:
        cur.execute(STAFF_GAP_SQL, {"as_of": as_of, "end": end})
        rows: list[Any] = cur.fetchall()
    return [
        f"{ROLES[lang][r['role']]} {r['present']}/{r['planned_heads']}{'' if lang == 'en' else ' คน'}"
        f"{moved_words(moved.get(r['role'], 0), lang)}"
        for r in rows
        if r["present"] < r["planned_heads"]
    ]


def _late_trucks(conn: psycopg.Connection[Any], start: datetime, as_of: datetime, lang: str) -> list[LateTruck]:
    params = {"start": start, "as_of": as_of, "late_after": LATE_AFTER_MIN, "window": CAUSE_WINDOW_H}
    with conn.cursor() as cur:
        cur.execute(LATE_SQL, params)
        rows: list[Any] = cur.fetchall()
    loads = _loads(conn, start, as_of) if rows else {}
    return [
        {
            "trip_id": r["trip_id"],
            "destination": r["hub_th"],
            "destination_en": r["hub_en"],
            "planned_departure": r["planned_departure"],
            "departed_at": r["departed_at"],
            "late_minutes": r["late_minutes"],
            "still_here": r["still_here"],
            "causes": _causes(r, loads.get(r["trip_id"]), lang),
        }
        for r in rows
    ]


def _loads(conn: psycopg.Connection[Any], start: datetime, as_of: datetime) -> dict[int, tuple[int, int]]:
    """(parcels it took, parcels it holds) of each truck that left in the shift."""
    try:
        with conn.cursor() as cur:
            cur.execute(LOADS_SQL, {"start": start, "as_of": as_of})
            rows: list[Any] = cur.fetchall()
    except psycopg.errors.UndefinedColumn:  # a demo database from before kpi.truck had a capacity
        conn.rollback()
        return {}
    return {r["trip_id"]: (r["loaded"], r["capacity"]) for r in rows}


def _full_trucks(conn: psycopg.Connection[Any], start: datetime, as_of: datetime) -> list[FullTruck]:
    try:
        with conn.cursor() as cur:
            cur.execute(FULL_SQL, {"start": start, "as_of": as_of, "least": tools.FULL_LEAST})
            return list(cur.fetchall())  # type: ignore[arg-type]
    except psycopg.errors.UndefinedColumn:  # a demo database from before kpi.truck had a capacity
        conn.rollback()
        return []


def _hhmm(ts: datetime) -> str:
    return ts.astimezone(BANGKOK).strftime("%H:%M")


def _truck_line(t: LateTruck, lang: str) -> str:
    planned, left = _hhmm(t["planned_departure"]), t["departed_at"] and _hhmm(t["departed_at"])
    why = "; ".join(c["text"] for c in t["causes"])
    if lang == "en":
        went = f"left {left}" if left else "not left yet"
        why = why or "the data gives no cause"
        return f"- {t['destination_en']}, planned {planned}, {went}, {t['late_minutes']} min late: {why}"
    went, why = f"ออก {left}" if left else "ยังไม่ออก", why or "ข้อมูลที่มีไม่ได้บอกสาเหตุ"
    return f"- รถไป{t['destination']} ตามแผน {planned} {went} ช้า {t['late_minutes']} นาที: {why}"


def _full_lines(trucks: list[FullTruck], lang: str) -> list[str]:
    if not trucks:
        return []
    en, more = lang == "en", len(trucks) - SHOWN_FULL
    lines = [
        f"Trucks that left full, with parcels still here: {len(trucks)}"
        if en
        else f"รถเต็ม {len(trucks)} เที่ยว ของขึ้นไม่หมด"
    ]
    for t in trucks[:SHOWN_FULL]:
        at, holds, left = _hhmm(t["departed_at"]), f"{t['capacity']:,}", f"{t['left_behind']:,}"
        lines.append(
            f"- {t['destination_en']}, left {at}, holds {holds}: {left} sorted parcels left behind"
            if en
            else f"- รถไป{t['destination']} ออก {at} จุ {holds} ชิ้น ของที่คัดแล้วตกค้าง {left} ชิ้น"
        )
    if more > 0:
        lines.append(f"- and {more} more" if en else f"- และอีก {more} เที่ยว")
    return lines


def _text_en(s: Summary, partial: bool) -> str:
    q = s["queues"]
    lines = [
        f"Shift {_hhmm(s['shift_start'])}–{_hhmm(s['shift_end'])}"
        + (f" (up to {_hhmm(s['as_of'])}, the shift is not over)" if partial else ""),
        f"In {s['received']:,}, out {s['dispatched']:,}, still in the center {s['backlog']:,}"
        f" (to unload {q['unload']:,}, to induct {q['induct']:,}, to sort by hand {q['manual_sort']:,})",
    ]
    if s["late_trucks"]:
        lines.append(f"Trucks more than {LATE_AFTER_MIN} minutes late: {len(s['late_trucks'])}")
        lines += [_truck_line(t, "en") for t in s["late_trucks"]]
    else:
        lines.append("No truck left late")
    lines += _full_lines(s["full_trucks"], "en")
    if s["staffing_gaps"]:
        lines.append(f"Fewer people than planned: {', '.join(s['staffing_gaps'])}")
    if s["moves"]:
        lines.append(f"Moves confirmed ({s['confirmations']}): {list_moves(s['moves'], 'en')}")
    else:
        lines.append("No moves were confirmed this shift")
    return "\n".join(lines)


def _text(s: Summary, partial: bool) -> str:
    lines = [
        f"สรุปกะ {_hhmm(s['shift_start'])}–{_hhmm(s['shift_end'])}"
        + (f" (นับถึง {_hhmm(s['as_of'])} กะยังไม่จบ)" if partial else ""),
        f"เข้า {s['received']:,} ชิ้น ออก {s['dispatched']:,} ชิ้น ค้างในศูนย์ {s['backlog']:,} ชิ้น"
        f" (รอขนลง {s['queues']['unload']:,} รอป้อนสายพาน {s['queues']['induct']:,}"
        f" รอคัดมือ {s['queues']['manual_sort']:,})",
    ]
    if s["late_trucks"]:
        lines.append(f"รถออกช้าเกิน {LATE_AFTER_MIN} นาที {len(s['late_trucks'])} เที่ยว")
        lines += [_truck_line(t, "th") for t in s["late_trucks"]]
    else:
        lines.append("ไม่มีรถออกช้า")
    lines += _full_lines(s["full_trucks"], "th")
    if s["staffing_gaps"]:
        lines.append(f"คนน้อยกว่าแผนในกะนี้: {', '.join(s['staffing_gaps'])}")
    if s["moves"]:
        lines.append(f"ย้ายคนที่ยืนยันแล้ว {s['confirmations']} ครั้ง: {list_moves(s['moves'], 'th')}")
    else:
        lines.append("ไม่มีการยืนยันย้ายคนในกะนี้")
    return "\n".join(lines)


def end_of_shift(conn: psycopg.Connection[Any], as_of: datetime, lang: str = "th") -> Summary:
    """The summary of the shift ending at, or running at, `as_of` (timezone-aware). Reads nothing after it.

    `lang` is the language of its sentences: `text`, the causes and the staffing gaps.
    """
    start, end = shift_period(as_of)
    with conn.cursor() as cur:
        cur.execute(FLOW_SQL, {"start": start, "as_of": as_of})
        flow: Any = cur.fetchone()
    queues = tools.queues(conn, as_of)
    # one list per confirmation; the first instant of the next shift must not count its confirmations
    counted = tools.confirmed_moves(conn, as_of - timedelta(microseconds=1))
    moves = [m for confirmed in counted for m in confirmed]
    gaps = _staff_gaps(conn, end, as_of, moves, lang)
    summary: Summary = {
        "shift_start": start,
        "shift_end": end,
        "as_of": as_of,
        "received": flow["received"],
        "dispatched": flow["dispatched"],
        "backlog": flow["backlog"],
        "ready": flow["ready"],
        "queues": queues,
        "staffing_gaps": gaps,
        "late_trucks": _late_trucks(conn, start, as_of, lang),
        "full_trucks": _full_trucks(conn, start, as_of),
        "moves": moves,
        "confirmations": len(counted),
        "text": "",
        "sources": [
            "kpi.parcel_progress",
            "kpi.truck",
            "kpi.sorter_outage",
            "kpi.planned_staff",
            "kpi.staff_on_shift",
            "kpi.confirmed_move",
        ],
        "simulated": True,
    }
    summary["text"] = (_text_en if lang == "en" else _text)(summary, partial=as_of < end)
    return summary
