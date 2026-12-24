"""The answers the desk gives from its own figures, for every question question.py can read.

/api/ask and LINE use them when there is no model, and for the subjects a model has nothing to add to: the
sorter, counts and lists, an earlier shift, a truck that has left. Every number comes from a query made for
this answer, and a question about one truck is never answered with another.
"""

import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from typing import Any

import psycopg
from typing_extensions import TypedDict

from . import causes, orders, question, summary, tools
from .agent import (
    BANGKOK,
    FIXED_REPLIES,
    FIXED_REPLIES_EN,
    ROLE_IN,
    WORTH_A_MESSAGE,
    Answer,
    Floor,
    State,
    _hhmm,
    by_risk,
    draft_message,
    lang_of,
    list_moves,
    moves_text,
    span,
    stopped_words,
    truck_text,
)
from .assistant import floor_result, trace, trucks_result
from .planner import ROLES, Outlook, Plan, advise, shift_end
from .question import Asked, Hub, Kind, Place, Shift
from .tools import SOURCE, TripRisk

FAR = 24  # hours; the furthest ahead a truck is looked for
LISTED = 6  # trucks named in one answer
LATE = ("late", "stopped", "full")
JUST_CUT = timedelta(minutes=45)  # a truck this short after its cut-off is still the one people ask about
ASK_MODEL = ("truck", "risk", "most", "floor", "attack", "elsewhere", "other")
ROLE_NAMES = {"th": {**ROLE_IN["th"], "load": "ขึ้นรถ"}, "en": {**ROLE_IN["en"], "load": "loading"}}

# Every round to the places asked about, a day back and a day ahead. What missed one is counted at its cut-off.
ROUNDS_SQL = """
select t.trip_id, t.hub_th, t.hub_en, t.cutoff, t.planned_departure,
    case when t.departed_at <= %(as_of)s then t.departed_at end as departed_at,
    case when t.cutoff <= %(as_of)s then (
        select count(*) from kpi.parcel_progress pp
        where pp.promised_trip_id = t.trip_id
          and (case when pp.exception_at <= t.cutoff
                    then pp.sorted_at > pp.exception_at and pp.sorted_at <= t.cutoff
                    else pp.first_sorted_at <= t.cutoff
               end) is not true
    )::int end as missed
from kpi.truck t
where t.hub_en = any(%(hubs)s) and t.cutoff > %(since)s and t.cutoff <= %(until)s
order by t.cutoff, t.trip_id
"""

STOPS_SQL = """
select state, start_ts as start, case when end_ts <= %(as_of)s then end_ts end as ended
from kpi.sorter_outage
where start_ts > %(since)s - interval '12 hours' and start_ts <= %(as_of)s and end_ts > %(since)s
order by start_ts
"""

# parcels in, sorted for good and out between two moments, as summary.FLOW_SQL counts them
DONE_SQL = """
select count(*) filter (where arrived_at > %(since)s and arrived_at <= %(as_of)s)::int as received,
    count(*) filter (where departed_at > %(since)s and departed_at <= %(as_of)s)::int as dispatched,
    count(*) filter (where sorted_at > %(since)s and sorted_at <= %(as_of)s)::int as sorted,
    count(*) filter (where sorted_at > %(as_of)s - interval '15 minutes' and sorted_at <= %(as_of)s)::int as lately
from kpi.parcel_progress
where arrived_at > %(since)s - interval '72 hours'
"""

STAFF_SQL = """
select p.role, p.planned_heads as planned, count(s.role)::int as present
from kpi.planned_staff p
left join kpi.staff_on_shift s on s.role = p.role and s.until_ts = p.until_ts and s.from_ts <= %(as_of)s
where p.until_ts = %(end)s
group by p.role, p.planned_heads
"""


class Round(TypedDict):
    trip_id: int
    hub_th: str
    hub_en: str
    cutoff: datetime
    planned_departure: datetime
    departed_at: datetime | None
    missed: int | None  # None before its cut-off


def rounds(
    conn: psycopg.Connection[Any], as_of: datetime, hubs: Sequence[Hub], since: datetime, until: datetime
) -> list[Round]:
    """The trucks to `hubs` with a cut-off after `since` and up to `until`, as they stand at `as_of`."""
    with conn.cursor() as cur:
        cur.execute(ROUNDS_SQL, {"as_of": as_of, "hubs": [h.en for h in hubs], "since": since, "until": until})
        return list(cur.fetchall())


@dataclass(frozen=True)
class Desk:
    """How the answers read the floor."""

    trips: Callable[[datetime, int, int], list[TripRisk]]
    floor: Callable[[datetime], Floor]
    outlook: Callable[[datetime], Outlook]
    rounds: Callable[[datetime, Sequence[Hub], datetime, datetime], list[Round]]  # at, places, since, until
    connect: Callable[[datetime], psycopg.Connection[Any]]
    hubs: Callable[[], Sequence[Hub]]


@dataclass
class Said:
    """An answer before it is wrapped up for the page."""

    text: str
    source: str = ""
    trips: list[TripRisk] = field(default_factory=list)
    draft: str | None = None
    kind: str = "answer"
    evidence: list[dict[str, Any]] = field(default_factory=list)


@dataclass(frozen=True)
class Ask:
    """One question on its way to an answer."""

    q: Asked
    words: str
    at: datetime
    hours: int
    lang: str
    desk: Desk

    def say(self, th: str, en: str) -> str:
        return en if self.lang == "en" else th

    @property
    def when(self) -> str:
        return self.say(f"ณ {_hhmm(self.at)}", f"At {_hhmm(self.at)}")

    def hub(self, row: Mapping[str, Any]) -> str:
        return str(row["hub_en"] if self.lang == "en" else row["hub_th"])

    def rows(self, sql: str, at: datetime | None = None, **args: Any) -> list[Any]:
        at = at or self.at
        with self.desk.connect(at) as conn, conn.cursor() as cur:
            cur.execute(sql, {"as_of": at, **args})  # type: ignore[arg-type]
            return list(cur.fetchall())


def for_model(q: Asked, as_of: datetime, hours: int, desk: Desk) -> list[int] | None:
    """The trucks a question is about, when a model should answer it (none for a question about all of them);
    None when the answer comes from here. A model is only shown the trucks of the next `hours`."""
    if q.topic not in ASK_MODEL or q.unknown or q.when or q.hours and q.hours != hours:
        return None
    if _of_a_shift(q):
        return None
    # a model is not told what rides the belt, so its total would not be the page's; nor does it look for a clock
    if q.topic == "floor" and not q.role or q.clock and not q.places:
        return None
    if q.topic != "truck":
        return []
    ask = Ask(q, "", as_of, hours, "th", desk)
    if len(q.hubs) != 1 or q.clock or q.gone or q.departs:
        return None
    found = _pick(ask, _rounds(ask), q.hubs[0])
    if found is None or not as_of < found["cutoff"] <= as_of + timedelta(hours=hours):
        return None
    return [found["trip_id"]]


def reply(state: State, desk: Desk) -> tuple[Answer, str | None]:
    """The answer to the question in `state`, and the message it proposes to the floor, if any."""
    words, as_of = state["question"], datetime.fromisoformat(state["as_of"])
    q = question.read(words, desk.hubs(), state.get("history", []))  # type: ignore[arg-type]
    ask = Ask(q, words, as_of, state["hours"], lang_of(words), desk)
    said = _reply(ask)
    trip = said.trips[0]["trip_id"] if said.trips else None
    answer: Answer = {
        "question": words,
        "as_of": as_of.astimezone(BANGKOK).isoformat(),
        "text": said.text,
        "trips": said.trips[:LISTED],
        "source": said.source,
        "model": None,
        "kind": said.kind,
        "numbers": trace(said.text, said.evidence, as_of, trip, ask.lang)[0] if said.evidence else [],
        "causes": [c["code"] for c in said.trips[0].get("causes", [])[:2]] if len(said.trips) == 1 else [],
    }
    return answer, said.draft


def _reply(ask: Ask) -> Said:
    q = ask.q
    if q.topic in question.SMALL_TALK or q.topic in FIXED:
        return _fixed(ask)
    if q.unknown or q.places and not q.hubs:
        return _not_served(ask)
    if q.when and q.topic not in ("order", "moves", "assist", "first"):
        return _other_time(ask)
    if _of_a_shift(q):
        return _shift_named(ask)
    if q.topic == "order":
        return _order(ask)
    if q.before and q.clock and q.topic == "truck" and not _goes_at(ask, q.clock):
        # the truck spoken of before has no round then, so the time is another truck's
        return _at_clock(ask)
    if q.places:
        return _assist(ask) if q.topic == "assist" and len(q.hubs) == 1 else _named(ask)
    if q.clock and q.topic in AT_A_CLOCK and not NEAR_A_CLOCK.search(ask.words):
        return _at_clock(ask)
    if q.topic == "other" and OF_A_TRUCK.search(ask.words.strip()):
        return _which(ask)
    return ABOUT.get(q.topic, _decline)(ask)


# ---- what needs no figures

MENU = {
    "th": "ถามได้ เช่น “ชลบุรีทันไหม” “เครื่องหยุดนานหรือยัง” หรือพิมพ์ รถเสี่ยง, ควรย้ายใคร, คิวตอนนี้, สรุปกะ",
    "en": "Ask, for example, “Will Chonburi make it?” or “Is the sorter running?”, or type trucks at risk, "
    "who should move, queues now, shift so far.",
}
FIXED: dict[str, tuple[str, str, bool]] = {  # the Thai, the English, and whether the menu follows
    "hello": ("สวัสดีครับ", "Hello.", True),
    "thanks": ("ยินดีครับ มีอะไรให้ดูอีกถามได้เลย", "You're welcome. Ask me anything else.", True),
    "ok": ("รับทราบครับ", "Noted.", True),
    "bye": ("แล้วเจอกันครับ ขอให้กะราบรื่น", "See you. Have a smooth shift.", True),
    "help": ("ผมช่วยดูรถ คิว คน และเครื่องคัดแยกในศูนย์ได้ครับ", "I watch the trucks, queues, people and sorter here.", True),
    "unclear": ("ยังไม่เห็นคำถามครับ", "I don't see a question there.", True),
    "parcel": (
        "ยังค้นพัสดุทีละชิ้นไม่ได้ครับ ดูได้แค่จำนวนรวมของรถแต่ละคันและแต่ละจุดในศูนย์",
        "I can't look up single parcels. I only see totals for each truck and each stage in the hub.",
        False,
    ),
    "cancel": (
        "ยังไม่ได้ยกเลิกหรือสั่งอะไรครับ ถ้าการ์ดคำสั่งยังรอยืนยัน กด “ยกเลิก” ที่การ์ดนั้นบนบอร์ด "
        "ถ้ายืนยันไปแล้ว ให้ยกเลิกที่การ์ดเดิมหรือในรายการคำสั่งหน้าส่งกะ แล้วบอกทีมด้วย",
        "Nothing has been cancelled or ordered. If the order's card still waits, press “Cancel” on it on the board. "
        "If it is already confirmed, cancel it from the same card "
        "or the orders on the handover page, and tell the team.",
        False,
    ),
    "confirm": (
        "ยืนยันด้วยการพิมพ์ไม่ได้ครับ กดปุ่ม “ยืนยัน” ใต้ข้อความในการ์ดคำสั่งบนบอร์ด ถ้ายังไม่มีการ์ด พิมพ์คำสั่งก่อน เช่น “เร่งรถชลบุรี”",
        "Typing does not confirm anything. Press “Confirm” under the message on the order's card on the board. "
        "If there is no card yet, give the order first, for example “rush the Chonburi truck”.",
        False,
    ),
    "real": (
        "ถ้าเป็นเดโม ศูนย์ พัสดุ และคนทั้งหมดเป็นข้อมูลจำลองครับ คำตอบอ่านจากข้อมูลชุดเดียวกับบนบอร์ด",
        "In the demo the hub, the parcels and the people are all simulated. Answers read the same data as the board.",
        False,
    ),
}  # fmt: skip


def _fixed(ask: Ask) -> Said:
    th, en, menu = FIXED[ask.q.topic]
    text = ask.say(th, en) + (f"\n{MENU[ask.lang]}" if menu else "")
    return Said(text, kind="out_of_scope" if ask.q.topic in ("unclear", "parcel") else "answer")


def _decline(ask: Ask) -> Said:
    if ask.q.topic == "attack":
        return Said((FIXED_REPLIES_EN if ask.lang == "en" else FIXED_REPLIES)["refuse"], kind="refuse")
    text = ask.say(
        "ยังตอบเรื่องนี้ไม่ได้ครับ ถามได้เรื่องรถแต่ละคัน ของที่รอ คนหน้างาน รถเข้า และเครื่องคัดแยก",
        "I can't answer that yet. Ask me about a truck, what is waiting, the people on the floor, inbound trucks "
        "or the sorter.",
    )
    return Said(text, kind="out_of_scope")


# "why?" and "when does it leave?", with no truck named before
OF_A_TRUCK = re.compile(
    r"^(?:แล้ว)?(?:ทำไม|เพราะ|ออก|มัน|คันนี้)|^(?:and |so )?(?:why|when|it|what about it)\b", re.IGNORECASE
)


def _which(ask: Ask) -> Said:
    return Said(
        ask.say(
            "หมายถึงรถคันไหนครับ บอกปลายทางด้วย เช่น “ทำไมชลบุรีไม่ทัน”",
            "Which truck do you mean? Name where it goes, for example “why is Chonburi late?”",
        )
    )


def _not_served(ask: Ask) -> Said:
    if ask.q.unknown and re.search("ภาค|สายใต้|สายเหนือ|อีสาน", ask.q.unknown):
        return Said("ตอบทั้งภาคไม่ได้ครับ บอกชื่อจังหวัดปลายทางมาได้เลย เช่น “ชลบุรีทันไหม”")
    if ask.q.unknown:
        return Said(
            ask.say(
                f"ไม่รู้จักปลายทาง “{ask.q.unknown}” ครับ ลองพิมพ์ชื่อจังหวัด เช่น “ชลบุรีทันไหม”",
                f"I don't know a destination called “{ask.q.unknown}”. Try a province: “will Chonburi make it?”",
            )
        )
    names = [p.en if ask.lang == "en" else p.th for p in ask.q.places]
    there = " or ".join(names) if ask.lang == "en" else "หรือ".join(names)
    return Said(ask.say(f"ไม่มีรถจากศูนย์นี้ไป{there}ครับ", f"This hub has no truck to {there}."), source="kpi.truck")


# ---- trucks


def _span(minutes: float, lang: str) -> str:
    return span(max(0, round(minutes)), lang)


def _minutes(delta: timedelta) -> float:
    return delta / timedelta(minutes=1)


def _rounds(ask: Ask, since: datetime | None = None, until: datetime | None = None) -> list[Round]:
    ahead = timedelta(hours=FAR)
    return ask.desk.rounds(ask.at, ask.q.hubs, since or ask.at - ahead, until or ask.at + ahead)


def _goes_at(ask: Ask, clock: str) -> bool:
    return any(clock in (_hhmm(r["cutoff"]), _hhmm(r["planned_departure"])) for r in _rounds(ask))


def _pick(ask: Ask, rounds: Sequence[Round], hub: Hub) -> Round | None:
    """The round a question about `hub` means: at the time it gives, just gone, or the next one."""
    mine = [r for r in rounds if r["hub_en"] == hub.en]
    if ask.q.clock:
        timed = [r for r in mine if ask.q.clock in (_hhmm(r["cutoff"]), _hhmm(r["planned_departure"]))]
        if timed:
            return min(timed, key=lambda r: abs(r["cutoff"] - ask.at))
    past = [r for r in mine if r["cutoff"] <= ask.at]
    ahead = [r for r in mine if r["cutoff"] > ask.at]
    if past:
        last, still_here = past[-1], past[-1]["departed_at"] is None
        recent = ask.at - last["cutoff"]
        if ask.q.gone and recent <= timedelta(hours=3) or still_here and recent <= JUST_CUT:
            return last
    return ahead[0] if ahead else past[-1] if past else None


def _ahead(ask: Ask, picked: Sequence[Round]) -> dict[int, TripRisk]:
    """The figures of the rounds that have not cut off yet."""
    later = [r for r in picked if r["cutoff"] > ask.at]
    if not later:
        return {}
    far = max(_minutes(r["cutoff"] - ask.at) for r in later)
    trips = ask.desk.trips(ask.at, max(ask.hours, min(FAR, int(far // 60) + 1)), 1000)
    return {t["trip_id"]: t for t in trips}


def _left(ask: Ask, r: Round, rounds: Sequence[Round]) -> str:
    """A round past its cut-off: whether it has gone, what missed it, and the next one."""
    hub, cut, out = ask.hub(r), _hhmm(r["cutoff"]), r["departed_at"]
    day = "" if r["cutoff"].astimezone(BANGKOK).date() == ask.at.astimezone(BANGKOK).date() else "เมื่อวาน"
    if out:
        th, en = f"ออกไปแล้วเมื่อ {_hhmm(out)}", f"left at {_hhmm(out)}"
    elif r["planned_departure"] > ask.at:
        th = f"ยังไม่ออก กำหนดออก {_hhmm(r['planned_departure'])}"
        en = f"has not left yet, it is due out at {_hhmm(r['planned_departure'])}"
    else:
        th = f"ยังไม่ออก เลยกำหนด {_hhmm(r['planned_departure'])} แล้ว"
        en = f"has not left yet, it was due out at {_hhmm(r['planned_departure'])}"
    missed = r["missed"] or 0
    th += f" ของตกรอบ {missed:,} ชิ้น" if missed else " ของคัดทันครบ"
    en += f". {missed:,} parcels missed it" if missed else ". All of its parcels were sorted in time"
    after = next((x for x in rounds if x["hub_en"] == r["hub_en"] and x["cutoff"] > ask.at), None)
    if after:
        th += f" รอบถัดไปตัดรอบ {_day(ask, after['cutoff'])}"
        en += f". The next one cuts off at {_day(ask, after['cutoff'])}"
    since = f"{' yesterday' if day else ''}"
    return ask.say(f"รถไป{hub} ตัดรอบ {day}{cut} {th}", f"the {cut} truck to {hub}{since} {en}")


def _day(ask: Ask, ts: datetime) -> str:
    """The time, with the day when it is not today's."""
    days = (ts.astimezone(BANGKOK).date() - ask.at.astimezone(BANGKOK).date()).days
    if not days:
        return _hhmm(ts)
    th, en = {1: ("พรุ่งนี้", "tomorrow"), -1: ("เมื่อวาน", "yesterday")}.get(days, ("", ""))
    return ask.say(f"{_hhmm(ts)} {th}", f"{_hhmm(ts)} {en}").strip()


def _named(ask: Ask) -> Said:
    rounds = _rounds(ask)
    picked = [r for hub in ask.q.hubs if (r := _pick(ask, rounds, hub))]
    if not picked:
        names = [h.en if ask.lang == "en" else h.th for h in ask.q.hubs]
        there = " or ".join(names) if ask.lang == "en" else "หรือ".join(names)
        no = ask.say(
            f"{ask.when} ไม่มีรถไป{there}ใน {FAR} ชั่วโมงข้างหน้า",
            f"{ask.when} no truck goes to {there} in the next {FAR} hours.",
        )
        return Said(no, "kpi.truck")
    picked.sort(key=lambda r: r["cutoff"])
    trips = _ahead(ask, picked)
    told, about = [], []
    for r in picked:
        trip = trips.get(r["trip_id"])
        if trip:
            about.append(trip)
            told.append(truck_text(trip, ask.at, ask.lang, short=len(picked) > 1, down=_down(ask)))
        else:
            told.append(_left(ask, r, rounds))
    if len(told) == 1 and about and about[0].get("on_time") == "late" and not about[0].get("causes"):
        told[0] += _where_held(ask, about[0])
    if len(told) == 1 and (ask.q.departs or ask.q.gone) and about:
        out = _day(ask, picked[0]["planned_departure"])
        yet = "ยังไม่ออก " if ask.q.gone else ""
        told[0] = ask.say(f"{yet}กำหนดออก {out} {told[0]}", f"{told[0]}. It is due out at {out}")
    missing = ask.q.clock and not any(
        ask.q.clock in (_hhmm(r["cutoff"]), _hhmm(r["planned_departure"])) for r in picked
    )
    first = ask.say(f"ไม่มีรอบ {ask.q.clock} ", f"there is no {ask.q.clock} truck there; ") if missing else ""
    if len(told) == 1:
        text = f"{ask.when} {first}{told[0]}" + ("." if ask.lang == "en" else "")
    else:
        if about and (since := ask.desk.floor(ask.at).get("stopped_since")):
            stop = stopped_words(since, ask.at, ask.lang)
            first += ask.say(f"{stop} จึงยังประเมินไม่ได้ว่าจะทันไหม", f"{stop}, so there is no estimate yet")
        text = f"{ask.when} {first}".rstrip() + "".join(f"\n• {t}" for t in told)
    return Said(
        text,
        SOURCE,
        about,
        draft_message(ask.at, about) if len(picked) == 1 else None,
        evidence=[trucks_result(about, ask.hours, ask.lang)],
    )


# "will the 15:05 make it?": the trucks of that time, unless it says before, after or between
AT_A_CLOCK = ("risk", "other", "count", "next", "full", "left")
NEAR_A_CLOCK = re.compile(
    r"ก่อน|หลัง|ถึง|ภายใน|ระหว่าง|\b(?:before|after|until|till|by|between|from|since)\b", re.IGNORECASE
)


def _at_clock(ask: Ask) -> Said:
    """The trucks that cut off at the time asked about, or that are due out then when none does."""
    clock, everywhere = ask.q.clock, tuple(ask.desk.hubs())
    near = ask.desk.rounds(ask.at, everywhere, ask.at - timedelta(hours=3), ask.at + timedelta(hours=FAR))
    for time in ("cutoff", "planned_departure"):
        if then := [r for r in near if _hhmm(r[time]) == clock]:  # type: ignore[literal-required]
            day = min(then, key=lambda r: abs(r["cutoff"] - ask.at))["cutoff"]
            names = {r["hub_en"] for r in then if abs(r["cutoff"] - day) < timedelta(hours=1)}
            return _named(replace(ask, q=replace(ask.q, hubs=tuple(h for h in everywhere if h.en in names))))
    text = ask.say(f"{ask.when} ไม่มีรถตัดรอบ {clock}", f"{ask.when} no truck cuts off at {clock}.")
    if later := min((r for r in near if r["cutoff"] > ask.at), key=lambda r: r["cutoff"], default=None):
        at = _day(ask, later["cutoff"])
        text += ask.say(f" คันถัดไปคือรถไป{ask.hub(later)} ตัดรอบ {at}", f" The next one goes to {ask.hub(later)} at {at}.")
    return Said(text, "kpi.truck")


def _where_held(ask: Ask, trip: TripRisk) -> str:
    """For a late truck that nothing in the data explains: where most of its parcels wait."""
    with ask.desk.connect(ask.at) as conn:
        held = causes.bottleneck(conn, ask.at, trip["trip_id"])
    if not held:
        return ""
    said = causes.HELD_AT[ask.lang][held[0]].format(held[1])
    return ask.say(f" {said}", f". {said[0].upper()}{said[1:]}" if ask.lang == "en" else "")


def _down(ask: Ask) -> bool:
    return ask.desk.floor(ask.at).get("stopped_since") is not None


def _window(ask: Ask) -> tuple[list[TripRisk], int]:
    hours = min(FAR, max(1, ask.q.hours or ask.hours))
    return ask.desk.trips(ask.at, hours, 1000), hours


def _within(ask: Ask, hours: int) -> str:
    return ask.say(f"ใน {hours} ชั่วโมงข้างหน้า", f"in the next {hours} hours")


def _none_due(ask: Ask, hours: int) -> Said:
    """No truck in the window: say so, and which comes after it."""
    text = ask.say(
        f"{ask.when} ไม่มีรถตัดรอบ{_within(ask, hours)}", f"{ask.when} no truck cuts off {_within(ask, hours)}."
    )
    later = min(ask.desk.trips(ask.at, FAR, 1000), key=lambda t: t["cutoff"], default=None) if hours < FAR else None
    if later:
        at = _day(ask, later["cutoff"])
        text += ask.say(f" คันถัดไปคือรถไป{ask.hub(later)} ตัดรอบ {at}", f" The next one goes to {ask.hub(later)} at {at}.")
    return Said(text, "kpi.truck")


def _loss(trip: TripRisk, lang: str) -> str:
    """What a truck stands to lose, in a few words for a list."""
    how, th = trip.get("on_time"), lang != "en"
    if how == "full":
        n = f"{trip.get('left_behind', 0):,}"
        return f"รถเต็ม ขึ้นไม่ได้ราว {n} ชิ้น" if th else f"full, about {n} will not fit"
    miss = trip.get("will_miss")
    if how == "late" and miss:
        return f"ไม่ทันราว {miss:,} ชิ้น" if th else f"about {miss:,} will miss it"
    n = f"{trip['waiting_sort']:,}"
    return f"รอคัด {n} ชิ้น" if th else f"{n} still to sort"


def _list(ask: Ask, trips: Sequence[TripRisk]) -> str:
    lines = [f"\n• {_hhmm(t['cutoff'])} {ask.hub(t)} {_loss(t, ask.lang)}" for t in trips[:LISTED]]
    more = len(trips) - LISTED
    return "".join(lines) + (ask.say(f"\nและอีก {more} คัน", f"\nand {more} more") if more > 0 else "")


def _count(ask: Ask) -> Said:
    trips, hours = _window(ask)
    if not trips:
        return _none_due(ask, hours)
    late = [t for t in by_risk(trips) if t.get("on_time") in LATE]
    within, n = _within(ask, hours), len(trips)
    since = ask.desk.floor(ask.at).get("stopped_since")
    evidence = [trucks_result(trips, hours, ask.lang)]
    if since:
        waiting = [t for t in late if t.get("on_time") == "stopped"]
        stop = stopped_words(since, ask.at, ask.lang)
        text = ask.say(
            f"{ask.when} {stop} จึงยังประเมินไม่ได้ว่าคันไหนจะทัน {within}มีรถ {n} คัน ยังมีของรอคัด {len(waiting)} คัน",
            f"{ask.when} {stop}, so there is no estimate yet. Trucks cutting off {within}: {n}, "
            f"with parcels still to sort: {len(waiting)}",
        )
    elif late:
        miss = sum(t.get("will_miss") or 0 for t in late if t.get("on_time") == "late")
        lost = ask.say(f" รวมราว {miss:,} ชิ้น", f", about {miss:,} parcels in all") if miss and len(late) > 1 else ""
        text = ask.say(
            f"{ask.when} {within}มีรถ {n} คัน น่าจะมีของตกรอบ {len(late)} คัน{lost}",
            f"{ask.when} trucks cutting off {within}: {n}. Likely to leave parcels behind: {len(late)}{lost}",
        )
    else:
        first = min(trips, key=lambda t: t["cutoff"])
        text = ask.say(
            f"{ask.when} {within}มีรถ {n} คัน น่าจะทันทุกคัน คันแรกไป{ask.hub(first)} ตัดรอบ {_hhmm(first['cutoff'])}",
            f"{ask.when} every truck cutting off {within} should make it ({n}). "
            f"The first goes to {ask.hub(first)} at {_hhmm(first['cutoff'])}.",
        )
    return Said(text + _list(ask, late), SOURCE, late, evidence=evidence)


def _risk(ask: Ask) -> Said:
    trips, hours = _window(ask)
    late = [t for t in by_risk(trips) if t.get("on_time") in LATE]
    if not trips or not late and "on_time" in trips[0] or _down(ask):
        return _count(ask)
    top = by_risk(trips)[0]
    more = len(late) - 1
    text = f"{ask.when} " + truck_text(top, ask.at, ask.lang, first=True)
    if more > 0:
        text += ask.say(f" นอกจากนี้ยังมีอีก {more} คันที่น่าจะมีของตกรอบ", f". {more} more are likely to leave parcels behind")
    text += "." if ask.lang == "en" else ""
    return Said(
        text, SOURCE, [top, *late[1:]], draft_message(ask.at, [top]), evidence=[trucks_result(trips, hours, ask.lang)]
    )


def _next(ask: Ask) -> Said:
    trips, hours = _window(ask)
    if not trips:
        return _none_due(ask, hours)
    cut = min(t["cutoff"] for t in trips)
    first = [t for t in by_risk(trips) if t["cutoff"] == cut]
    evidence = [trucks_result(first, hours, ask.lang)]
    if len(first) == 1:
        text = f"{ask.when} " + truck_text(first[0], ask.at, ask.lang, down=_down(ask))
        return Said(text + ("." if ask.lang == "en" else ""), SOURCE, first, evidence=evidence)
    left = _span(_minutes(cut - ask.at), ask.lang)
    text = ask.say(
        f"{ask.when} รอบถัดไปตัดรอบ {_hhmm(cut)} อีก {left} มี {len(first)} คัน",
        f"{ask.when} the next cut-off is {_hhmm(cut)}, in {left}, for {len(first)} trucks",
    )
    return Said(text + _list(ask, first), SOURCE, first, evidence=evidence)


def _most(ask: Ask) -> Said:
    trips, hours = _window(ask)
    top = max(trips, key=lambda t: t["waiting_sort"], default=None)
    if top is None:
        return _none_due(ask, hours)
    if not top["waiting_sort"]:
        return _count(ask)
    n, of = f"{top['waiting_sort']:,}", f"{top['promised']:,}"
    text = ask.say(
        f"{ask.when} รถที่ยังมีของรอคัดมากที่สุดคือรถไป{ask.hub(top)} ตัดรอบ {_hhmm(top['cutoff'])} ยังรอคัด {n} จาก {of} ชิ้น",
        f"{ask.when} the truck with the most parcels still to sort goes to {ask.hub(top)}, cut-off "
        f"{_hhmm(top['cutoff'])}, with {n} of {of} waiting.",
    )
    return Said(text, SOURCE, [top], evidence=[trucks_result(trips, hours, ask.lang)])


def _full(ask: Ask) -> Said:
    trips, hours = _window(ask)
    if not trips:
        return _none_due(ask, hours)
    full = [t for t in by_risk(trips) if t.get("on_time") == "full"]
    within = _within(ask, hours)
    if not full:
        text = ask.say(f"{ask.when} {within}ไม่มีรถที่น่าจะเต็ม", f"{ask.when} no truck {within} looks like it will be full.")
        return Said(text, SOURCE)
    text = ask.say(
        f"{ask.when} {within}มีรถที่น่าจะเต็ม {len(full)} คัน ส่วนที่เกินต้องใช้รถเสริม",
        f"{ask.when} trucks that look full {within}: {len(full)}. What does not fit takes an extra truck",
    )
    return Said(text + _list(ask, full), SOURCE, full, evidence=[trucks_result(full, hours, ask.lang)])


# ---- what to do


def _order_words(ask: Ask, o: orders.Order) -> str:
    """What an order should bring, as one clause."""
    kind, before, after = o["kind"], o["before"], o["after"]
    if kind == "extra":
        name = ask.say("ขอรถเสริม", "an extra truck")
        got = ask.say(f"รับของที่ไปกับคันนี้ไม่ได้ราว {before:,} ชิ้น", f"would take the about {before:,} parcels this one cannot")
        none = ask.say("ยังไม่จำเป็น ของน่าจะไปกับคันนี้ได้หมด", "is not needed, everything should fit and make it")
        return f"{name} {got if before else none}"
    if kind == "hold":
        name = ask.say(f"เลื่อนออกไป {o['minutes']} นาที", f"holding it {o['minutes']} minutes")
    else:
        name = ask.say("เร่งคัดของคันนี้ก่อน", "sorting its parcels first")
    if not o["known"]:
        return ask.say(
            f"{name} ยังบอกไม่ได้ว่าจะช่วยได้กี่ชิ้น เพราะเครื่องคัดแยกหยุดอยู่",
            f"{name} cannot be counted while the sorter is stopped",
        )
    if before == 0:
        return ask.say(f"{name} ไม่จำเป็น ของน่าจะทันอยู่แล้ว", f"{name} is not needed, its parcels should make it")
    if after >= before:
        return ask.say(
            f"{name} ไม่ช่วยให้ทันเพิ่ม ของยังตกรอบราว {before:,} ชิ้น", f"{name} would not help, about {before:,} still miss it"
        )
    return ask.say(
        f"{name} ของที่ตกรอบน่าจะลดจาก {before:,} เหลือ {after:,} ชิ้น",
        f"{name} should bring the parcels left behind from {before:,} to {after:,}",
    )


def _next_trip(ask: Ask) -> Round | None:
    """The one truck named that can still be ordered about."""
    ahead = [r for r in _rounds(ask) if ask.at < r["cutoff"] <= ask.at + timedelta(hours=12)]
    timed = [r for r in ahead if _hhmm(r["cutoff"]) == ask.q.clock]
    return next(iter(timed or ahead), None)


def _order(ask: Ask) -> Said:
    q = ask.q
    if len(q.hubs) != 1:
        some = [h.en if ask.lang == "en" else h.th for h in q.hubs]
        text = ask.say(
            "สั่งได้ทีละคันครับ บอกปลายทางด้วย เช่น “เร่งรถชลบุรี”",
            "One truck at a time: name where it goes, for example “rush the Chonburi truck”.",
        )
        if some:
            text = ask.say(
                f"สั่งได้ทีละคันครับ จะเอาคันไหน: {', '.join(some)}", f"One truck at a time. Which one: {', '.join(some)}?"
            )
        return Said(text)
    minutes = q.minutes or 20
    if q.order == "hold" and not 5 <= minutes <= 60:
        return Said(
            ask.say(
                f"เลื่อนรถได้ครั้งละ 5 ถึง 60 นาทีครับ {minutes} นาทีจึงสั่งไม่ได้",
                f"A truck can be held 5 to 60 minutes, so {minutes} is not possible.",
            )
        )
    r = _next_trip(ask)
    if r is None:
        return _named(ask)
    kind: Kind = q.order or "rush"
    with ask.desk.connect(ask.at) as conn:
        f = orders.facts(conn, ask.at, r["trip_id"], kind, minutes, ask.lang)
    order, message = orders.compose(ask.at, f)
    helps = order["before"] > order["after"] or kind == "hold" and not order["known"]
    truck = ask.say(f"รถไป{ask.hub(r)} ตัดรอบ {_hhmm(r['cutoff'])}", f"the {_hhmm(r['cutoff'])} truck to {ask.hub(r)}:")
    text = f"{ask.when} {truck} {_order_words(ask, order)}" + ("." if ask.lang == "en" else "")
    what_if = re.search(r"ถ้า|\bif\b|ไหม|มั้ย|ดีไหม|\?", ask.words)
    return Said(text, orders.SOURCE, [f["truck"]], message if helps and not what_if else None)


def _choices(ask: Ask, trip_id: int) -> list[orders.Order]:
    """The orders that help this truck, the best first."""
    with ask.desk.connect(ask.at) as conn:
        best = orders.choices(conn, ask.at, trip_id)
        return [
            orders.compose(ask.at, orders.facts(conn, ask.at, trip_id, c["kind"], c["minutes"] or 20, ask.lang))[0]
            for c in best[:2]
        ]


def _assist(ask: Ask) -> Said:
    """What would help one truck."""
    r = _next_trip(ask)
    said = _named(ask)
    if r is None or not said.trips:
        return said
    choices = _choices(ask, r["trip_id"])
    if choices:
        said.text += ask.say("\nทำได้: ", "\nWhat would help: ") + ask.say(" หรือ", "; or ").join(
            _order_words(ask, c) for c in choices
        )
    return said


def _plan(ask: Ask) -> tuple[Floor, Plan | None]:
    floor = ask.desk.floor(ask.at)
    if not floor["heads"]:
        return floor, None
    outlook = ask.desk.outlook(ask.at)
    return {**floor, "look": outlook.get("look")}, advise(floor["queues"], floor["heads"], ask.at, outlook)


def _first(ask: Ask) -> Said:
    """The one thing to do first: the order or the moves that save the most parcels, with that figure."""
    trips, hours = _window(ask)
    floor, plan = _plan(ask)
    if since := floor.get("stopped_since"):
        took = _span(_minutes(ask.at - since), ask.lang)
        text = ask.say(
            f"{ask.when} ตามเรื่องเครื่องคัดแยกก่อน หยุดมาตั้งแต่ {_hhmm(since)} ({took}) แล้ว",
            f"{ask.when} get the sorter running first, it has been stopped since {_hhmm(since)} ({took}).",
        )
        hour = ask.at + timedelta(hours=1)
        soon = [t for t in trips if t["cutoff"] <= hour and t["waiting_sort"] >= WORTH_A_MESSAGE]
        soon.sort(key=lambda t: -t["waiting_sort"])
        if soon:
            t = soon[0]
            text += ask.say(
                f" ระหว่างนี้เตรียมเลื่อนรถไป{ask.hub(t)} ตัดรอบ {_hhmm(t['cutoff'])} ยังรอคัด {t['waiting_sort']:,} ชิ้น",
                f" Meanwhile be ready to hold the {_hhmm(t['cutoff'])} truck to {ask.hub(t)}, "
                f"{t['waiting_sort']:,} still to sort.",
            )
        return Said(text, f"kpi.sorter_outage, {SOURCE}", soon[:1], evidence=[trucks_result(trips, hours, ask.lang)])
    late = [t for t in by_risk(trips) if t.get("on_time") in LATE]
    worst = max(late, key=lambda t: max(t.get("will_miss") or 0, t.get("left_behind", 0)), default=None)
    saves = plan["missed_before"] - plan["missed_after"] if plan else 0
    choice = next(iter(_choices(ask, worst["trip_id"])), None) if worst else None
    if plan and plan["moves"] and (choice is None or saves >= choice["before"] - choice["after"]):
        moved = list_moves(plan["moves"], ask.lang)
        text = ask.say(f"{ask.when} ย้ายคนก่อน: {moved}", f"{ask.when} move people first: {moved}")
        if saves > 0:
            before, after = f"{plan['missed_before']:,}", f"{plan['missed_after']:,}"
            text += ask.say(
                f" ของที่ตกรอบน่าจะลดจาก {before} เหลือ {after} ชิ้น",
                f", which should bring the parcels left behind from {before} to {after}",
            )
        return Said(text, "kpi.parcel_progress, kpi.truck, kpi.staff_on_shift, kpi.volume_plan")
    if worst and choice:
        text = ask.say(
            f"{ask.when} ดูรถไป{ask.hub(worst)} ตัดรอบ {_hhmm(worst['cutoff'])} ก่อน ",
            f"{ask.when} start with the {_hhmm(worst['cutoff'])} truck to {ask.hub(worst)}: ",
        )
        return Said(text + _order_words(ask, choice), orders.SOURCE, [worst])
    calm = _count(ask)
    if not late:
        calm.text = ask.say("ยังไม่มีอะไรต้องรีบทำครับ ", "Nothing is urgent. ") + calm.text
    return calm


def _moves(ask: Ask) -> Said:
    floor, plan = _plan(ask)
    text = moves_text(ask.at, floor, plan, ask.lang)
    return Said(text, "kpi.parcel_progress, kpi.truck, kpi.staff_on_shift, kpi.volume_plan")


# ---- the floor


def _stops(ask: Ask, since: datetime, at: datetime | None = None) -> list[Any]:
    return ask.rows(STOPS_SQL, at, since=since)


def _sorter(ask: Ask) -> Said:
    start = shift_end(ask.at - timedelta(microseconds=1)) - timedelta(hours=8)
    stops = _stops(ask, start)
    going = {s["state"]: s for s in reversed(stops) if s["ended"] is None}
    source = "kpi.sorter_outage, kpi.parcel_progress"
    [done] = ask.rows(DONE_SQL, since=start)
    if down := going.get("down"):
        text = f"{ask.when} {stopped_words(down['start'], ask.at, ask.lang)}"
        text += ask.say(" ข้อมูลที่มีไม่ได้บอกว่าจะกลับมาเดินเมื่อไร", ". The data does not say when it will run again.")
        return Said(text, source)
    rate = round(done["lately"] * 4, -2)
    if slow := going.get("slow"):
        since, took = _hhmm(slow["start"]), _span(_minutes(ask.at - slow["start"]), ask.lang)
        text = ask.say(
            f"{ask.when} เครื่องคัดแยกเดินอยู่แต่ช้ากว่าปกติ ตั้งแต่ {since} ({took})",
            f"{ask.when} the sorter is running, but slower than normal since {since} ({took})",
        )
    else:
        text = ask.say(f"{ask.when} เครื่องคัดแยกเดินอยู่", f"{ask.when} the sorter is running")
    if rate:
        text += ask.say(
            f" คัดได้ราว {rate:,} ชิ้น/ชม. (จาก 15 นาทีล่าสุด)", f", at about {rate:,} parcels an hour (last 15 minutes)"
        )
    elif not slow:
        text = ask.say(
            f"{ask.when} เครื่องคัดแยกไม่ได้หยุดเสีย แต่ 15 นาทีที่ผ่านมายังไม่มีของผ่านเครื่อง",
            f"{ask.when} the sorter is not broken, but no parcels went through it in the last 15 minutes",
        )
    over = [s for s in stops if s["state"] == "down" and s["ended"]]
    text += "" if ask.lang != "en" else "."
    if over:
        last = over[-1]
        minutes = _span(_minutes(last["ended"] - last["start"]), ask.lang)
        text += ask.say(
            f" กะนี้หยุดไป {len(over)} ครั้ง ล่าสุด {_hhmm(last['start'])}–{_hhmm(last['ended'])} ({minutes})",
            f" It has stopped {'once' if len(over) == 1 else f'{len(over)} times'} this shift, "
            f"last {_hhmm(last['start'])}–{_hhmm(last['ended'])} ({minutes}).",
        )
    else:
        text += ask.say(" กะนี้ยังไม่เคยหยุด", " It has not stopped this shift.")
    return Said(text, source)


def _floor(ask: Ask) -> Said:
    """The queues and the people of the whole center, the one asked about first."""
    floor, lang = ask.desk.floor(ask.at), ask.lang
    queues, heads, name = floor["queues"], floor["heads"], ROLE_NAMES[ask.lang]
    if ask.q.role == "load":
        return _staffing(ask)
    # the page counts what rides the belt as waiting too, and so does the total here
    total = max(sum(queues.values()), floor.get("to_sort", 0))
    belt = total - sum(queues.values())
    result = floor_result(queues, {r: heads.get(r, 0) for r in queues})
    evidence = [{**result, "waiting_parcels": {**queues, "belt": belt}, "waiting_total": total}]
    source = "kpi.parcel_progress, kpi.staff_on_shift"

    def one(role: str) -> str:
        n, people = queues.get(role, 0), heads.get(role, 0)
        if lang == "en":
            return f"{name[role]} {n:,} ({people} {'person' if people == 1 else 'people'})"
        return f"{name[role]} {n:,} ชิ้น ({people} คน)"

    by_size = sorted(queues, key=lambda r: -queues[r])
    if role := ask.q.role if ask.q.role in queues else None:
        n, people = queues[role], heads.get(role, 0)
        rest = ", ".join(one(r) for r in by_size if r != role)
        text = ask.say(
            f"{ask.when} {name[role]}มีคน {people} คน ของรออยู่ {n:,} ชิ้น จุดอื่น: {rest}",
            f"{ask.when} {name[role]} has {people} {'person' if people == 1 else 'people'} "
            f"and {n:,} parcels waiting. Others: {rest}.",
        )
    elif total:
        each = ", ".join(one(r) for r in by_size)
        if belt:
            each += ask.say(f", บนสายพาน {belt:,} ชิ้น", f", on the belt {belt:,}")
        text = ask.say(
            f"{ask.when} ทั้งศูนย์มีของรอคัด {total:,} ชิ้น: {each}",
            f"{ask.when} {total:,} parcels are waiting to be sorted: {each}.",
        )
    else:
        each = ", ".join(one(r) for r in queues)
        text = ask.say(
            f"{ask.when} ไม่มีของรอคิวที่จุดไหน: {each}", f"{ask.when} no parcels are waiting at any stage: {each}."
        )
    if since := floor.get("stopped_since"):
        text += ask.say("\n", "\n") + ask.say("", "Note: ") + stopped_words(since, ask.at, lang)
        text += ask.say(" คิวจะยังไม่ลดจนกว่าเครื่องจะเดิน", ", so the queues will not shrink until it runs.")
    return Said(text, source, evidence=evidence)


def _staffing(ask: Ask) -> Said:
    end = shift_end(ask.at)
    rows = {r["role"]: r for r in ask.rows(STAFF_SQL, end=end)}
    confirmed = ask.desk.floor(ask.at).get("confirmed", [])
    if not rows:
        return Said(
            ask.say(f"{ask.when} ไม่มีข้อมูลแผนคนของกะนี้", f"{ask.when} there is no staffing plan for this shift."),
            "kpi.planned_staff",
        )
    order = sorted((r for r in (*ROLES, "load") if r in rows), key=lambda r: r != ask.q.role)
    name = ROLE_NAMES[ask.lang]
    each = ", ".join(f"{name[r]} {rows[r]['present']}/{rows[r]['planned']}" for r in order)
    short = [r for r in order if rows[r]["present"] < rows[r]["planned"]]
    if ask.q.role in rows and ask.q.role in short:
        short = [ask.q.role]
    missing = sum(rows[r]["planned"] - rows[r]["present"] for r in short)
    shift = f"{_hhmm(end - timedelta(hours=8))}–{_hhmm(end)}"
    if short:
        where = ", ".join(name[r] for r in short)
        text = ask.say(
            f"{ask.when} กะ {shift} คนมาน้อยกว่าแผน {missing} คน ที่{where}",
            f"{ask.when} the {shift} shift is {missing} short of plan, at {where}",
        )
    else:
        text = ask.say(
            f"{ask.when} กะ {shift} คนมาครบตามแผน", f"{ask.when} the {shift} shift has everyone it planned for"
        )
    text += ask.say(f" (มา/แผน: {each})", f" (came/planned: {each}).")
    if confirmed:
        text += ask.say(
            f"\nย้ายที่ยืนยันแล้ว: {list_moves(confirmed, 'th')}", f"\nMoves confirmed since: {list_moves(confirmed, 'en')}"
        )
    return Said(text, "kpi.staff_on_shift, kpi.planned_staff")


def _inbound(ask: Ask) -> Said:
    hours = min(FAR, max(1, ask.q.hours or 6))
    with ask.desk.connect(ask.at) as conn:
        trucks = tools.inbound_trucks(conn, ask.at, hours=hours, limit=200)
    here = [t for t in trucks if t["arrived_at"]]
    overdue = [t for t in trucks if not t["arrived_at"] and t["planned_arrival"] <= ask.at]
    due = [t for t in trucks if not t["arrived_at"] and t["planned_arrival"] > ask.at]
    text = f"{ask.when} "
    if due:
        t = due[0]
        left = _span(_minutes(t["planned_arrival"] - ask.at), ask.lang)
        text += ask.say(
            f"รถเข้าคันถัดไปตามแผน {_hhmm(t['planned_arrival'])} (อีก {left}) "
            f"จาก {t['origin_code']} {t['parcel_count']:,} ชิ้น",
            f"the next inbound truck is planned for {_hhmm(t['planned_arrival'])} (in {left}), "
            f"from {t['origin_code']} with {t['parcel_count']:,} parcels.",
        )
    else:
        text += ask.say(
            f"ไม่มีรถเข้าตามแผนใน {hours} ชั่วโมงข้างหน้า", f"no inbound truck is planned in the next {hours} hours."
        )
    if overdue:
        text += ask.say(
            f"\nเลยเวลาตามแผนแล้วยังไม่ถึง {len(overdue)} คัน", f"\nPast their time and not here yet: {len(overdue)}."
        )
        t = overdue[0]
        text += ask.say(
            f" คันที่ช้าสุดจาก {t['origin_code']} กำหนด {_hhmm(t['planned_arrival'])}",
            f" The latest is from {t['origin_code']}, due {_hhmm(t['planned_arrival'])}.",
        )
    if here:
        aboard = sum(t["parcel_count"] - t["unloaded"] for t in here)
        text += ask.say(
            f"\nอยู่ที่ศูนย์แล้ว {len(here)} คัน ยังไม่ได้ขนลง {aboard:,} ชิ้น",
            f"\n{len(here)} are here with {aboard:,} parcels still on board.",
        )
    return Said(text, "kpi.inbound_truck, kpi.parcel_progress")


def _day_start(at: datetime) -> datetime:
    """07:00, when the hub's day and its first shift begin."""
    local = at.astimezone(BANGKOK)
    seven = local.replace(hour=7, minute=0, second=0, microsecond=0)
    return seven if local > seven else seven - timedelta(days=1)


def _totals(ask: Ask) -> Said:
    start = _day_start(ask.at) if ask.q.today else shift_end(ask.at - timedelta(microseconds=1)) - timedelta(hours=8)
    [n] = ask.rows(DONE_SQL, since=start)
    since = ask.say(f"ตั้งแต่ {_hhmm(start)}" if ask.q.today else f"กะนี้ (ตั้งแต่ {_hhmm(start)})", f"since {_hhmm(start)}")
    text = ask.say(
        f"{ask.when} {since} ของเข้า {n['received']:,} ชิ้น คัดเสร็จ {n['sorted']:,} ชิ้น ออกไปกับรถ {n['dispatched']:,} ชิ้น",
        f"{ask.when}, {since}: {n['received']:,} parcels came in, "
        f"{n['sorted']:,} were sorted and {n['dispatched']:,} left on trucks.",
    )
    return Said(text, "kpi.parcel_progress")


def _in_hub(ask: Ask) -> Said:
    with ask.desk.connect(ask.at) as conn:
        w = tools.waiting(conn, ask.at)
    total = w["to_sort"] + w["to_load"]
    text = ask.say(
        f"{ask.when} ในศูนย์มีของ {total:,} ชิ้น ยังไม่คัด {w['to_sort']:,} ชิ้น คัดแล้วรอขึ้นรถ {w['to_load']:,} ชิ้น",
        f"{ask.when} there are {total:,} parcels in the hub: {w['to_sort']:,} still to sort "
        f"and {w['to_load']:,} sorted, waiting for their truck.",
    )
    return Said(text, "kpi.parcel_progress")


# ---- another time


def _periods(ask: Ask) -> list[tuple[datetime, datetime]]:
    """The shifts a question about an earlier time means, each (start, end), all of them over."""
    now = shift_end(ask.at) - timedelta(hours=8)
    if ask.q.when == "last_shift":
        return [(now - timedelta(hours=8), now)]
    today = ask.at.astimezone(BANGKOK).replace(hour=7, minute=0, second=0, microsecond=0)
    if ask.q.when == "last_night":
        end = today if ask.at >= today else today - timedelta(days=1)
        return [(end - timedelta(hours=8), end)]
    ends = [today - timedelta(hours=8 * n) for n in (2, 1, 0)]
    return [(e - timedelta(hours=8), e) for e in ends if e <= ask.at]


SHIFT_STARTS: dict[Shift, int] = {"morning": 7, "evening": 15, "night": 23}
SHIFT_NAMES = {"morning": ("กะเช้า", "morning shift"), "evening": ("กะบ่าย", "evening shift"),
               "night": ("กะดึก", "night shift")}  # fmt: skip


def _of_a_shift(q: Asked) -> bool:
    """Whether it asks how a shift it names went, or what has missed its truck so far."""
    if q.places or q.clock or q.hours:
        return False
    return (
        q.missed
        and q.topic in ("risk", "count", "other", "totals")
        or bool(q.shift and q.topic in ("risk", "count", "summary", "totals", "sorter", "other"))
    )


def _period_of(ask: Ask, shift: Shift) -> tuple[datetime, datetime]:
    """The newest shift of that name that has begun; one that is over, if the question says yesterday or last."""
    start = ask.at.astimezone(BANGKOK).replace(hour=SHIFT_STARTS[shift], minute=0, second=0, microsecond=0)
    if start > ask.at:
        start -= timedelta(days=1)
    over = timedelta(hours=8)
    if ask.q.when == "yesterday" and shift != "night" and start.date() == ask.at.astimezone(BANGKOK).date():
        start -= timedelta(days=1)
    if start + over > ask.at and (ask.q.when or re.search(r"ที่แล้ว|ก่อน|\blast\b|\bprevious\b", ask.words.lower())):
        start -= timedelta(days=1)
    return start, start + over


def _shift_named(ask: Ask) -> Said:
    q = ask.q
    if q.shift:
        start, end = _period_of(ask, q.shift)
        if end <= ask.at:
            name = _shift_name(ask, q.shift, start, end)
            return _stopped_in(ask, start, end, name) if q.topic == "sorter" else _earlier(ask, [(start, end)], name)
    if q.topic == "sorter":
        return _sorter(ask)
    return _missed_so_far(ask) if q.missed or q.topic == "risk" else _this_shift(ask)


def _shift_name(ask: Ask, shift: Shift, start: datetime, end: datetime) -> str:
    today = ask.at.astimezone(BANGKOK).date()
    th, en = SHIFT_NAMES[shift]
    hours = f"({_hhmm(start)}–{_hhmm(end)})"
    if shift == "night" and end.date() == today:
        return ask.say(f"{th}เมื่อคืน {hours}", f"Last night's shift {hours}")
    days = (today - start.date()).days
    if days > 1:
        return ask.say(f"{th} {start:%d/%m} {hours}", f"{en.capitalize()} of {start:%d/%m} {hours}")
    return ask.say(f"{th}{'เมื่อวาน' if days else 'วันนี้'} {hours}", f"{'Yesterday' if days else 'Today'}'s {en} {hours}")


def _missed_so_far(ask: Ask) -> Said:
    """What missed the trucks that have left, as the handover counts it, and what is still to come."""
    start = shift_end(ask.at) - timedelta(hours=8)
    name = ask.say("กะนี้", "this shift")
    if ask.q.today and not ask.q.shift:
        start = ask.at.astimezone(BANGKOK).replace(hour=7, minute=0, second=0, microsecond=0)
        start -= timedelta(days=start > ask.at)
        name = ask.say("วันนี้", "today")
    trucks = missed = 0
    since = start
    while since < ask.at:  # shift by shift, for the recorded days begin again between two of them
        until = min(since + timedelta(hours=8), ask.at)
        with ask.desk.connect(until if until == ask.at else until - timedelta(microseconds=1)) as conn:
            row: Any = conn.execute(TRUCKS_OF_SQL, {"since": since, "as_of": until}).fetchone()
        trucks, missed, since = trucks + row["short"], missed + row["missed"], until
    text = ask.say(
        f"{ask.when} {name}ตั้งแต่ {_hhmm(start)} "
        + (f"ของตกรอบไปแล้ว {missed:,} ชิ้น จากรถ {trucks} คัน" if missed else "ยังไม่มีของตกรอบ"),
        f"{ask.when} "
        + (f"{missed:,} parcels have missed their truck" if missed else "no parcel has missed its truck")
        + f" {name}, since {_hhmm(start)}"
        + (f", on {trucks} {'truck' if trucks == 1 else 'trucks'}." if missed else "."),
    )
    trips, hours = _window(ask)
    ahead = [t for t in trips if t.get("on_time") == "late"]
    if ahead:
        more = sum(t.get("will_miss") or 0 for t in ahead)
        text += ask.say(
            f"\nใน {hours} ชั่วโมงข้างหน้าน่าจะตกรอบอีกราว {more:,} ชิ้น จากรถ {len(ahead)} คัน",
            f"\nIn the next {hours} hours about {more:,} more will likely miss {len(ahead)} "
            f"{'truck' if len(ahead) == 1 else 'trucks'}.",
        )
    return Said(text, "kpi.truck, kpi.parcel_progress")


def _other_time(ask: Ask) -> Said:
    q = ask.q
    if q.when == "tomorrow":
        return _tomorrow(ask)
    if q.when == "past":
        text = ask.say(
            "ในแชตดูย้อนหลังได้แค่กะที่แล้วกับเมื่อวานครับ ถ้าจะดูเวลาอื่น เลื่อนเวลาบนบอร์ดย้อนได้ 7 วัน แล้วถามใหม่",
            "In the chat I can only look back to the last shift and yesterday. For another time, "
            "move the board's clock back, "
            "up to 7 days, and ask again.",
        )
        return Said(text, kind="out_of_scope")
    named = _period_of(ask, q.shift) if q.shift and q.when == "yesterday" else None
    periods = [named] if named else _periods(ask)
    start, end = periods[0][0], periods[-1][1]
    name = _shift_name(ask, q.shift, start, end) if named and q.shift else _period_name(ask, start, end)
    if q.hubs:
        rounds = [r for r in _rounds(ask, start, end)]
        if not rounds:
            hubs = ", ".join(h.en if ask.lang == "en" else h.th for h in q.hubs)
            return Said(ask.say(f"{name} ไม่มีรถไป{hubs}", f"{name}: no truck went to {hubs}."), "kpi.truck")
        return Said(name + "".join(f"\n• {_was(ask, r)}" for r in rounds[:12]), SOURCE)
    if q.topic == "sorter":
        return _stopped_in(ask, start, end, name)
    return _earlier(ask, periods, name)


def _stopped_in(ask: Ask, start: datetime, end: datetime, name: str) -> Said:
    stops = [s for s in _stops(ask, start) if s["state"] == "down" and s["start"] < end]
    if not stops:
        return Said(ask.say(f"{name} เครื่องคัดแยกไม่ได้หยุด", f"{name}: the sorter did not stop."), "kpi.sorter_outage")
    each = ", ".join(f"{_hhmm(s['start'])}–{_hhmm(s['ended'] or ask.at)}" for s in stops)
    text = ask.say(
        f"{name} เครื่องคัดแยกหยุด {len(stops)} ครั้ง: {each}",
        f"{name}: the sorter stopped {'once' if len(stops) == 1 else f'{len(stops)} times'}: {each}.",
    )
    return Said(text, "kpi.sorter_outage")


def _period_name(ask: Ask, start: datetime, end: datetime) -> str:
    hours = f"{_hhmm(start)}–{_hhmm(end)}"
    if ask.q.when == "last_shift":
        return ask.say(f"กะที่แล้ว ({hours})", f"Last shift ({hours})")
    if ask.q.when == "last_night":
        return ask.say(f"กะดึกเมื่อคืน ({hours})", f"Last night's shift ({hours})")
    return ask.say(f"เมื่อวาน ({hours}{' ของวันนี้' if _hhmm(end) == '07:00' else ''})", f"Yesterday ({hours})")


def _was(ask: Ask, r: Round) -> str:
    out = r["departed_at"]
    left = ask.say(f"ออก {_hhmm(out)}", f"left {_hhmm(out)}") if out else ask.say("ยังไม่ออก", "has not left")
    n = r["missed"] or 0
    missed = (
        ask.say(f"ตกรอบ {n:,} ชิ้น", f"{n:,} parcels missed it") if n else ask.say("ของทันครบ", "every parcel made it")
    )
    return ask.say(
        f"{ask.hub(r)} ตัดรอบ {_hhmm(r['cutoff'])} {left} {missed}",
        f"{ask.hub(r)}, cut-off {_hhmm(r['cutoff'])}: {left}, {missed}",
    )


TRUCKS_OF_SQL = """
select count(*)::int as trucks, coalesce(sum(n.missed), 0)::int as missed,
    (count(*) filter (where n.missed > 0))::int as short
from kpi.truck t
cross join lateral (
    select count(*) filter (
        where (case when pp.exception_at <= t.cutoff
                    then pp.sorted_at > pp.exception_at and pp.sorted_at <= t.cutoff
                    else pp.first_sorted_at <= t.cutoff
               end) is not true
    ) as missed
    from kpi.parcel_progress pp
    where pp.promised_trip_id = t.trip_id
) n
where t.departed_at > %(since)s and t.departed_at <= %(as_of)s
"""


def _earlier(ask: Ask, periods: list[tuple[datetime, datetime]], name: str) -> Said:
    """The real summary of shifts that are over, added up."""
    shifts, trucks, missed = [], 0, 0
    for start, end in periods:
        last = end - timedelta(microseconds=1)  # the recorded days the shift itself was in, at the loop's end too
        with ask.desk.connect(last) as conn:
            shifts.append(summary.end_of_shift(conn, end, ask.lang))
            row: Any = conn.execute(TRUCKS_OF_SQL, {"since": start, "as_of": end}).fetchone()
        trucks, missed = trucks + row["trucks"], missed + row["missed"]
    received, out = sum(s["received"] for s in shifts), sum(s["dispatched"] for s in shifts)
    late = [t for s in shifts for t in s["late_trucks"]]
    full = sum(t["left_behind"] for s in shifts for t in s["full_trucks"])
    left = shifts[-1]["backlog"]
    asked = bool(re.search(r"ตกรอบ|ไม่ทัน|\bmiss", ask.words.lower()))
    if asked:  # what was asked comes first
        name += ask.say(
            f"\nของตกรอบ {missed:,} ชิ้น" if missed else "\nไม่มีของตกรอบ",
            f"\nParcels that missed their truck: {missed:,}" if missed else "\nNo parcel missed its truck",
        )
    text = ask.say(
        f"{name}\nเข้า {received:,} ชิ้น ออก {out:,} ชิ้น ค้างในศูนย์ตอนจบ {left:,} ชิ้น\nรถออก {trucks} เที่ยว ",
        f"{name}\nIn {received:,}, out {out:,}, in the hub at the end {left:,}\n{trucks} trucks left, ",
    )
    text += ask.say(
        f"ออกช้า {len(late)} เที่ยว" if late else "ไม่มีคันไหนออกช้า",
        f"{len(late)} of them late" if late else "none of them late",
    )
    worst = sorted(late, key=lambda t: -t["late_minutes"])[:3]
    for t in worst:
        hub = t["destination_en"] if ask.lang == "en" else t["destination"]
        why = f" ({'; '.join(c['text'] for c in t['causes'][:1])})" if t["causes"] else ""
        text += ask.say(
            f"\n• {hub} ช้า {_span(t['late_minutes'], 'th')}{why}",
            f"\n• {hub} {_span(t['late_minutes'], 'en')} late{why}",
        )
    if len(late) > len(worst):
        text += ask.say(f"\nและอีก {len(late) - len(worst)} เที่ยว", f"\nand {len(late) - len(worst)} more")
    if missed and not asked:
        text += ask.say(f"\nของที่คัดไม่ทันรอบ {missed:,} ชิ้น", f"\nParcels not sorted by their cut-off: {missed:,}")
    if full:
        text += ask.say(f"\nรถเต็ม ของขึ้นไม่หมด {full:,} ชิ้น", f"\nFull trucks left {full:,} parcels behind")
    if len(shifts) == 1 and shifts[0]["staffing_gaps"]:
        text += ask.say("\nคนน้อยกว่าแผน: ", "\nFewer people than planned: ") + ", ".join(shifts[0]["staffing_gaps"])
    return Said(text, ", ".join(shifts[0]["sources"]))


def _tomorrow(ask: Ask) -> Said:
    q = ask.q
    if not q.hubs:
        text = ask.say(
            f"ยังบอกเรื่องพรุ่งนี้หรือกะหน้าไม่ได้ครับ ประเมินรถได้ราว 3 ชั่วโมงข้างหน้า และบอกเวลาตัดรอบได้ {FAR} ชั่วโมงข้างหน้า "
            "เช่น “รถไปชลบุรีรอบหน้ากี่โมง”",
            f"I can't tell how tomorrow or the next shift will go. I estimate trucks about 3 hours ahead "
            f"and know the cut-offs "
            f"{FAR} hours ahead, for example “when is the next Chonburi truck?”",
        )
        return Said(text, kind="out_of_scope")
    rounds = [r for r in _rounds(ask) if r["cutoff"] > ask.at]
    lines = "".join(
        ask.say(
            f"\n• {ask.hub(r)} ตัดรอบ {_day(ask, r['cutoff'])}", f"\n• {ask.hub(r)}, cut-off {_day(ask, r['cutoff'])}"
        )
        for r in rounds
    )
    text = ask.say(
        f"รอบใน {FAR} ชั่วโมงข้างหน้า ยังเร็วไปที่จะบอกว่าของจะทันไหม{lines}",
        f"Trucks in the next {FAR} hours. It is too early to say whether parcels will make them.{lines}",
    )
    return Said(text if rounds else _named(ask).text, "kpi.truck")


ABOUT: dict[str, Callable[[Ask], Said]] = {
    "moves": _moves,
    "first": _first,
    "assist": _first,
    "sorter": _sorter,
    "count": _count,
    "next": _next,
    "most": _most,
    "full": _full,
    "inbound": _inbound,
    "totals": _totals,
    "left": _in_hub,
    "staffing": _staffing,
    "floor": _floor,
    "truck": _risk,
    "risk": _risk,
    "summary": lambda ask: _this_shift(ask),
}


def _this_shift(ask: Ask) -> Said:
    with ask.desk.connect(ask.at) as conn:
        s = summary.end_of_shift(conn, ask.at, ask.lang)
    return Said(s["text"], ", ".join(s["sources"]))


__all__ = ["Desk", "Place", "for_model", "reply"]
