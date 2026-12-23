"""Turns LINE events into LINE messages, so the chat can be tested without LINE or n8n.

An event comes in as LINE sent it, from the app's own webhook or from n8n; what comes back is the
`messages` list of a LINE reply, empty when the bot should stay quiet. The menu under the chat sends
the same words a person could type (COMMANDS), so the two can't drift apart. Message objects follow
the Messaging API reference:
https://developers.line.biz/en/reference/messaging-api/#message-objects
"""

import re
from collections.abc import Callable, Mapping
from datetime import datetime
from typing import Any, Literal, TypeVar

from typing_extensions import TypedDict

from .agent import BANGKOK, ROLE_IN, Floor, lang_of, list_moves
from .assistant import Number
from .causes import words as cause_words
from .planner import ROLES, Plan, hours_to_clear
from .summary import Summary
from .tools import TripRisk, Waiting

Message = dict[str, Any]
K = TypeVar("K", bound=str)
Card = Literal["risk", "moves", "queue", "shift"]
Asker = Callable[[str, str], dict[str, Any]]  # (question, who) -> the /api/ask answer
Cards = Callable[[Card, str], Message]  # (which, language) -> the card as it is right now

# the page's colours in its light theme; orange is only for what the assistant suggests doing
ORANGE, RED, INK, MUTE, FAINT, LINE_GREY = "#d9510a", "#b83232", "#171716", "#53514d", "#7a7872", "#e4e4e1"
# LINE's own limits: 5,000 characters of text, 400 of altText, 20 of a button's label
TEXT_MAX, ALT_MAX, LABEL_MAX = 5000, 400, 20
SHOWN_TRUCKS = 5
SHOWN_NEXT = 3

WORDS: dict[str, dict[str, str]] = {
    "th": {
        "at": "{0} น.",
        "sources": "ดูจาก {0}",
        "more_trucks": "และอีก {0} คัน ดูได้บนบอร์ด",
        "open": "เปิดบอร์ด",
        "risk_title": "รถ {0} คันน่าจะไม่ทันรอบ",
        "risk_alt": "รถ {0} คันน่าจะไม่ทันรอบ: {1}",
        "risk_means": "มีของที่จะคัดไม่เสร็จหรือขึ้นไม่ได้ก่อนรถออก",
        "risk_because": "สาเหตุหลัก: {0}",
        "cutoff": "ตัดรอบ {0}",
        "late": "คัดเสร็จราว {0} ช้าไป {1}",
        "unsorted": "ยังไม่ได้คัด {0} จาก {1} ชิ้น",
        "stopped": "สายพานหยุด ยังบอกเวลาเสร็จไม่ได้",
        "full": "รถเต็ม ของขึ้นไม่ได้ราว {0} ชิ้น",
        "waiting": "รอคัด {0} ชิ้น",
        "ask_why": "ทำไมรถไป{0}ไม่ทัน",
        "tap": "แตะชื่อปลายทางเพื่อถามว่าเพราะอะไร",
        "who": "ควรย้ายใคร",
        "calm_title": "รถทุกคันน่าจะทันรอบ",
        "calm_next": "เวลาปิดรับของ รอบถัดไป",
        "calm_free": "ไม่มีรถออกในช่วงนี้",
        "calm_none": "ไม่มีรถตัดรอบใน 3 ชั่วโมงข้างหน้า",
        "calm_sorted": "คัดครบแล้ว",
        "calm_tight": "เฉียดรอบ รอคัด {0}",
        "calm_ok": "เหลือคัด {0} ชิ้น",
        "calm_coming": "รอของเข้า {0} ชิ้น",
        "moves_title": "ควรย้าย {0} คนตอนนี้",
        "moves_none": "ตอนนี้ยังไม่ต้องย้ายใคร",
        "moves_no_help": "ของราว {0} ชิ้นน่าจะไม่ทันรถถึง {1} แต่ย้ายคนไม่ได้ช่วยให้ทันขึ้น",
        "moves_on_time": "ของที่รอคัดน่าจะทันรถทุกคันถึง {0}",
        "moves_until": "ของที่น่าจะไม่ทันรถก่อน {0}",
        "moves_clear": "เวลาที่{0}ใช้ทำของที่รออยู่",
        "moves_hours": "{0:.1f} ชม.",
        "moves_nobody": "ไม่มีคนทำ",
        "moves_stay": "ถ้าไม่ย้าย",
        "moves_go": "ถ้าย้ายตามนี้",
        "moves_why": "{0}มีของรอนานกว่า แต่ของต้องผ่าน{1}ก่อนขึ้นรถ เติมคนตรงนี้จึงช่วยให้ทันรถมากกว่า",
        "moves_confirm": "ยังไม่ได้สั่งย้าย หัวหน้ากะยืนยันได้บนบอร์ด",
        "moves_open": "ไปยืนยันบนบอร์ด",
        "people": "{0} คน",
        "pieces": "{0} ชิ้น",
        "queue_title": "คิวตอนนี้",
        "queue_nobody": "{0}มีของรอ แต่ไม่มีคนทำ",
        "queue_belt": "กำลังอยู่บนสายพาน",
        "queue_ready": "คัดแล้ว รอขึ้นรถ",
        "queue_ready_means": "รอรถตามรอบของตัวเอง",
        "queue_people": "{0} คน",
        "queue_time": "{0} คน ใช้เวลาอีกราว {1}",
        "queue_soon": "{0} คน ใช้เวลาไม่ถึง 5 นาที",
        "queue_minutes": "{0} นาที",
        "queue_hours": "{0:.1f} ชม.",
        "queue_note": "เวลาคิดจากคนและของที่รออยู่ตอนนี้ ไม่รวมของที่จะเข้ามาเพิ่ม",
        "help": (
            "ถามได้เลยครับ เช่น\n"
            "• รถไปเชียงใหม่ทันไหม\n"
            "• ทำไมรถไปขอนแก่นช้า\n"
            "• ป้อนสายพานมีกี่คน\n\n"
            "หรือกดเมนูใต้แชตเพื่อดู รถเสี่ยง ควรย้ายใคร คิวตอนนี้ และสรุปกะ\n\n"
            "ศูนย์และตัวเลขในแชตนี้เป็นข้อมูลจำลอง"
        ),
        "hello_group": (
            "สวัสดีครับ ผม sortdesk ช่วยดูรถและคิวในศูนย์คัดแยก\n"
            "แท็กชื่อผมแล้วถามได้เลย หรือพิมพ์ /ช่วย เพื่อดูวิธีใช้\n\n"
            "ศูนย์และตัวเลขเป็นข้อมูลจำลอง"
        ),
        "thanks": "ยินดีครับ มีอะไรให้ดูอีกถามได้เลย",
        "id": "รหัสของห้องนี้คือ\n{0}",
        "only_text": "ผมอ่านได้เฉพาะข้อความครับ ลองพิมพ์ถาม หรือกดปุ่มข้างล่างได้เลย",
    },
    "en": {
        "at": "{0}",
        "sources": "From {0}",
        "more_trucks": "and {0} more on the board",
        "open": "Open the board",
        "risk_means": "Some parcels will not be sorted, or will not fit, before the truck leaves",
        "risk_because": "Main reason: {0}",
        "risk_title": "Likely to miss the cut-off: {0}",
        "risk_alt": "Likely to miss the cut-off ({0}): {1}",
        "cutoff": "cut-off {0}",
        "late": "sorted by about {0}, {1} too late",
        "unsorted": "{0} of {1} parcels not sorted",
        "stopped": "sorter stopped, no finish time yet",
        "full": "truck full, about {0} parcels will not fit",
        "waiting": "{0} waiting",
        "ask_why": "Why will the {0} truck be late?",
        "tap": "Tap a destination to ask why",
        "who": "Who should move?",
        "calm_title": "Every truck should make its cut-off",
        "calm_next": "Next cut-offs",
        "calm_free": "No truck to load for now",
        "calm_none": "No truck cuts off in the next 3 hours",
        "calm_sorted": "all sorted",
        "calm_tight": "just in time, {0} waiting",
        "calm_ok": "{0} left to sort",
        "calm_coming": "{0} still to arrive",
        "moves_title": "People to move now: {0}",
        "moves_none": "Nobody needs to move right now",
        "moves_no_help": "About {0} parcels look likely to miss a truck by {1}, but moving people would not help",
        "moves_on_time": "Waiting parcels should make every truck up to {0}",
        "moves_until": "Parcels likely to miss a truck by {0}",
        "moves_clear": "Time to clear {0}",
        "moves_hours": "{0:.1f} h",
        "moves_nobody": "nobody there",
        "moves_stay": "If nobody moves",
        "moves_go": "With these moves",
        "moves_why": "Parcels wait longer at {0}, but they pass {1} before a truck, so people there save more",
        "moves_confirm": "Nothing has been ordered. The shift lead confirms on the board",
        "moves_open": "Confirm on the board",
        "people": "{0}",
        "pieces": "{0}",
        "queue_title": "Queues now",
        "queue_nobody": "Nobody is working {0}, and parcels wait there",
        "queue_belt": "on the belt",
        "queue_ready": "sorted, waiting to load",
        "queue_ready_means": "each waits for its own truck",
        "queue_people": "{0} people",
        "queue_time": "{0} people, about {1} to clear",
        "queue_soon": "{0} people, under 5 minutes to clear",
        "queue_minutes": "{0} min",
        "queue_hours": "{0:.1f} h",
        "queue_note": "Hours are for what waits now, without what is still to come",
        "help": (
            "Just ask, for example:\n"
            "• Will the Chiang Mai truck make it?\n"
            "• Why is the Khon Kaen truck late?\n"
            "• How many people are on induct?\n\n"
            "Or use the menu under the chat: trucks at risk, who to move, queues and the shift so far.\n\n"
            "The hub and the numbers in this chat are simulated data."
        ),
        "hello_group": (
            "Hi, I'm sortdesk. I watch the trucks and queues in the sort centre.\n"
            "Tag me with a question, or send /help.\n\n"
            "The hub and the numbers are simulated data."
        ),
        "thanks": "You're welcome. Ask me anything else.",
        "id": "This chat's ID is\n{0}",
        "only_text": "I can only read text. Type a question, or tap a button below.",
    },
}
# what the menu and the quick-reply buttons send, which is also what they show
ASKS: dict[str, dict[Card, str]] = {
    "th": {"risk": "รถเสี่ยง", "moves": "ควรย้ายใคร", "queue": "คิวตอนนี้", "shift": "สรุปกะ"},
    "en": {"risk": "Trucks at risk", "moves": "Who should move?", "queue": "Queues now", "shift": "Shift so far"},
}
CARDS: dict[Card, set[str]] = {
    "risk": {
        "รถเสี่ยง",
        "รถที่เสี่ยง",
        "แจ้งเตือน",
        "เตือน",
        "รถคันไหนเสี่ยง",
        "รถคันไหนเสี่ยงที่สุด",
        "เป็นยังไงบ้าง",
        "ตอนนี้เป็นยังไงบ้าง",
        "ตอนนี้เป็นไงบ้าง",
        "trucks at risk",
        "risk",
        "alerts",
        "alert",
    },
    "moves": {"ควรย้ายใคร", "ย้ายใคร", "ย้ายคน", "who should move", "moves", "who to move"},
    "queue": {"คิวตอนนี้", "คิว", "queues now", "queues", "queue"},
    "shift": {"สรุปกะ", "สรุป", "shift so far", "shift", "summary"},
}
COMMANDS = {
    "help": {"help", "ช่วย", "ช่วยด้วย", "วิธีใช้", "เมนู", "menu", "", "สวัสดี", "สวัสดีครับ", "สวัสดีค่ะ", "หวัดดี", "hi", "hello"},
    "thanks": {"ขอบคุณ", "ขอบคุณครับ", "ขอบคุณค่ะ", "ขอบใจ", "thanks", "thank you"},
    "id": {"id", "ไอดี", "รหัส", "groupid", "userid"},
}
# the KPI views in words a person on the floor uses
VIEWS = {
    "th": {
        "truck": "ตารางรถ",
        "parcel_progress": "สถานะพัสดุ",
        "staff_on_shift": "คนที่เข้ากะ",
        "planned_staff": "แผนกำลังคน",
        "volume_plan": "แผนปริมาณ",
        "sorter_outage": "บันทึกเครื่องหยุด",
        "inbound_truck": "รถเข้า",
        "confirmed_move": "การย้ายที่ยืนยัน",
    },
    "en": {
        "truck": "the truck schedule",
        "parcel_progress": "parcel scans",
        "staff_on_shift": "who is on shift",
        "planned_staff": "the staffing plan",
        "volume_plan": "the volume plan",
        "sorter_outage": "sorter stops",
        "inbound_truck": "inbound trucks",
        "confirmed_move": "confirmed moves",
    },
}


def _hhmm(value: str | datetime | None) -> str:
    if value is None:
        return "-"
    ts = datetime.fromisoformat(value) if isinstance(value, str) else value
    return ts.strftime("%H:%M")


def _span(minutes: int, lang: str) -> str:
    """74 -> "1 ชม. 14 นาที"."""
    hours, rest = divmod(minutes, 60)
    h, m = ("h", "min") if lang == "en" else ("ชม.", "นาที")
    return " ".join(
        part for part in (f"{hours} {h}" if hours else "", f"{rest} {m}" if rest or not hours else "") if part
    )


def _quick(lang: str) -> dict[str, Any]:
    return {"items": [{"type": "action", "action": _says(ask)} for ask in ASKS[lang].values()]}


def _says(text: str, label: str | None = None) -> dict[str, Any]:
    return {"type": "message", "label": (label or text)[:LABEL_MAX], "text": text}


def _text(text: str, lang: str) -> Message:
    return {"type": "text", "text": text[:TEXT_MAX], "quickReply": _quick(lang)}


def _t(text: str, size: str = "sm", color: str = INK, **more: Any) -> dict[str, Any]:
    return {"type": "text", "text": text, "size": size, "color": color, **more}


def _title(text: str) -> dict[str, Any]:
    return _t(text, "lg", weight="bold", wrap=True)


def _rule() -> dict[str, Any]:
    return {"type": "separator", "color": LINE_GREY}


def _row(label: str, value: str, color: str = INK, wide: int = 4) -> dict[str, Any]:
    """A label and its value; `wide` is how many ninths of the card the label gets."""
    return {
        "type": "box",
        "layout": "horizontal",
        "spacing": "md",
        "contents": [
            _t(label, color=MUTE, flex=wide, wrap=True),
            _t(value, color=color, flex=9 - wide, align="end", wrap=True, weight="bold"),
        ],
    }


def _button(action: dict[str, Any], main: bool = False) -> dict[str, Any]:
    style = {"style": "primary", "color": ORANGE} if main else {"style": "link", "color": INK}
    return {"type": "button", "height": "sm", **style, "action": action}


def _to_board(board_url: str | None, label: str, main: bool = False) -> list[dict[str, Any]]:
    return [_button({"type": "uri", "label": label[:LABEL_MAX], "uri": board_url}, main)] if board_url else []


def _card(
    body: list[dict[str, Any]], alt: str, lang: str, as_of: str | datetime | None, buttons: list[dict[str, Any]]
) -> Message:
    head = {
        "type": "box",
        "layout": "horizontal",
        "contents": [
            _t("sortdesk", "xs", FAINT, flex=1),
            *([_t(WORDS[lang]["at"].format(_hhmm(as_of)), "xs", FAINT, align="end")] if as_of else []),
        ],
    }
    bubble: dict[str, Any] = {
        "type": "bubble",
        "size": "mega",
        "body": {
            "type": "box",
            "layout": "vertical",
            "spacing": "md",
            "paddingAll": "18px",
            "contents": [head, *body],
        },
    }
    if buttons:
        bubble["footer"] = {
            "type": "box",
            "layout": "vertical",
            "spacing": "xs",
            "paddingTop": "0px",
            "contents": buttons,
        }
    return {"type": "flex", "altText": alt[:ALT_MAX], "contents": bubble, "quickReply": _quick(lang)}


def _read_from(numbers: list[Number], lang: str) -> str:
    """The places the answer's numbers were read from, in plain words. The board lists every number."""
    views = dict.fromkeys(v for n in numbers for v in re.findall(r"kpi\.(\w+)", n["source"]))
    return ", ".join(VIEWS[lang][v] for v in views if v in VIEWS[lang])


def answer_message(answer: dict[str, Any], board_url: str | None) -> Message:
    """One card: the answer, then what it was read from."""
    lang = lang_of(answer["question"])
    # a draft for the team waits for the shift lead on the board; LINE only gets the answer
    text = answer["text"]
    body = [_t(text[:2000], "md", wrap=True, lineSpacing="4px")]
    if places := _read_from(answer.get("numbers") or [], lang):
        body.append(_t(WORDS[lang]["sources"].format(places), "xxs", FAINT, wrap=True))
    return _card(body, text, lang, answer.get("as_of"), _to_board(board_url, WORDS[lang]["open"]))


def at_risk(trips: list[TripRisk]) -> list[TripRisk]:
    """The trucks worth a push message: estimated to miss the cut-off, held up by a stopped sorter, or full."""
    return [t for t in trips if t.get("on_time") in ("late", "stopped", "full")]


def _why_late(trip: TripRisk, lang: str) -> str:
    words, by = WORDS[lang], trip.get("sorted_by")
    if trip.get("on_time") == "stopped":
        said = words["stopped"]
    elif trip.get("on_time") == "full":
        said = words["full"].format(f"{trip['left_behind']:,}")
    else:
        late = max(1, round((by - trip["cutoff"]).total_seconds() / 60)) if by else 0
        said = words["late"].format(_hhmm(by.astimezone(BANGKOK) if by else None), _span(late, lang))
    return said


def alert_message(trips: list[TripRisk], as_of: datetime, board_url: str | None, lang: str = "th") -> Message:
    """One card for every truck in `trips`, so a check that finds three trucks costs one message."""
    words = WORDS[lang]
    # that it is full is already said
    why = [[cause_words(c, lang) for c in t.get("causes", []) if c["code"] != "truck_full"][:1] for t in trips]
    reasons = [w[0] for w in why if w]
    waiting = [t for t in trips if t.get("on_time") != "full"]
    # one reason for every truck that waits is said once, under the title
    shared = 1 < len(waiting) <= len(reasons) and len(set(reasons)) == 1
    rows: list[dict[str, Any]] = []
    for trip, reason in zip(trips[:SHOWN_TRUCKS], why, strict=False):
        hub = trip["hub_en"] if lang == "en" else trip["hub_th"]
        rows += [
            _rule(),
            {
                "type": "box",
                "layout": "vertical",
                "spacing": "xs",
                "action": _says(words["ask_why"].format(hub), hub),
                "contents": [
                    {
                        "type": "box",
                        "layout": "horizontal",
                        "contents": [
                            _t(hub, "md", weight="bold", flex=3, wrap=True),
                            _t(words["cutoff"].format(_hhmm(trip["cutoff"])), "sm", MUTE, align="end", flex=2),
                        ],
                    },
                    *(
                        [
                            _t(
                                words["unsorted"].format(f"{trip['waiting_sort']:,}", f"{trip['promised']:,}"),
                                color=RED,
                                wrap=True,
                            )
                        ]
                        if trip["waiting_sort"]
                        else []
                    ),
                    _t(_why_late(trip, lang), color=MUTE if trip["waiting_sort"] else RED, wrap=True),
                    *(_t(w, "xs", MUTE, wrap=True) for w in reason if not shared),
                ],
            },
        ]
    more = [words["more_trucks"].format(len(trips) - SHOWN_TRUCKS)] if len(trips) > SHOWN_TRUCKS else []
    names = ", ".join(
        f"{t['hub_en'] if lang == 'en' else t['hub_th']} {_hhmm(t['cutoff'])}" for t in trips[:SHOWN_TRUCKS]
    )
    body = [
        _title(words["risk_title"].format(len(trips))),
        _t(words["risk_means"], color=MUTE, wrap=True),
        *([_t(words["risk_because"].format(reasons[0]), color=MUTE, wrap=True)] if shared else []),
        *rows,
        *(_t(m, "xs", FAINT) for m in more),
        _t(words["tap"], "xxs", FAINT, wrap=True),
    ]
    buttons = [_button(_says(ASKS[lang]["moves"], words["who"]), main=True), *_to_board(board_url, words["open"])]
    return _card(body, " ".join([words["risk_alt"].format(len(trips), names), *more]), lang, as_of, buttons)


def risk_message(trips: list[TripRisk], as_of: datetime, board_url: str | None, lang: str = "th") -> Message:
    """What the menu's first button shows: the trucks at risk, or that there are none and which leave next."""
    late, words = at_risk(trips), WORDS[lang]
    if late:
        return alert_message(late, as_of, board_url, lang)
    title = words["calm_title"] if trips else words["calm_free"]
    body = [_title(title)]
    if not trips:
        body.append(_t(words["calm_none"], color=MUTE, wrap=True))
    else:
        body += [_rule(), _t(words["calm_next"], "xs", FAINT)]
    for trip in sorted(trips, key=lambda t: t["cutoff"])[:SHOWN_NEXT]:
        if trip["waiting_sort"]:
            state = words["calm_tight" if trip.get("on_time") == "tight" else "calm_ok"].format(
                f"{trip['waiting_sort']:,}"
            )
        elif trip["not_arrived"]:
            state = words["calm_coming"].format(f"{trip['not_arrived']:,}")
        else:
            state = words["calm_sorted"]
        hub = trip["hub_en"] if lang == "en" else trip["hub_th"]
        body.append(_row(f"{_hhmm(trip['cutoff'])}  {hub}", state))
    return _card(body, title, lang, as_of, _to_board(board_url, words["open"]))


def moves_message(plan: Plan, floor: Floor, as_of: datetime, board_url: str | None, lang: str = "th") -> Message:
    """Who the planner would move now. Reading only: the shift lead confirms on the board."""
    words, role, until = WORDS[lang], ROLE_IN[lang], _hhmm(plan["until"].astimezone(BANGKOK))
    before, after = plan["missed_before"], plan["missed_after"]
    if not plan["moves"]:
        body = [_title(words["moves_none"]), _t(_no_moves(plan, words), color=MUTE, wrap=True)]
        return _card(body, words["moves_none"], lang, as_of, _to_board(board_url, words["open"]))
    title = words["moves_title"].format(sum(m["people"] for m in plan["moves"]))
    body = [
        _title(title),
        _rule(),
        *(
            _row(f"{role[m['from_role']]} → {role[m['to_role']]}", words["people"].format(m["people"]), wide=7)
            for m in plan["moves"]
        ),
    ]
    if before != after:
        body += [
            _rule(),
            _t(words["moves_until"].format(until), "xs", FAINT, wrap=True),
            _row(words["moves_stay"], words["pieces"].format(f"{before:,}")),
            _row(words["moves_go"], words["pieces"].format(f"{after:,}")),
        ]
    else:  # no more parcels make their truck, so say what the moves are for
        for move in {m["to_role"]: m for m in plan["moves"]}.values():
            was = move["hours_before"]
            body += [
                _rule(),
                _t(words["moves_clear"].format(role[move["to_role"]]), "xs", FAINT, wrap=True),
                _row(words["moves_stay"], words["moves_nobody"] if was is None else words["moves_hours"].format(was)),
                _row(words["moves_go"], words["moves_hours"].format(move["hours_after"])),
            ]
    slowest = max(ROLES, key=lambda r: _hours(floor, r))
    # the queue card may show the longest wait where people are taken from, so say why; manual sort is a way
    # around the belt, so the reason holds only from the doors to the belt
    if after < before and slowest == "unload" and {"unload"} <= {m["from_role"] for m in plan["moves"]}:
        if all(m["to_role"] == "induct" for m in plan["moves"]):
            body.append(_t(words["moves_why"].format(role["unload"], role["induct"]), "xs", MUTE, wrap=True))
    body.append(_t(words["moves_confirm"], "xs", FAINT, wrap=True))
    alt = f"{title}: {list_moves(plan['moves'], lang)}"
    return _card(body, alt, lang, as_of, _to_board(board_url, words["moves_open"], main=True))


def _hours(floor: Floor, role: str) -> float:
    return hours_to_clear(role, floor["queues"].get(role, 0), floor["heads"].get(role, 0))


def _so_long(hours: float, words: Mapping[str, str]) -> str:
    """Under an hour in minutes, to the nearest five: "0.9 hours" is not how a shift lead tells time."""
    if hours < 0.95:
        return words["queue_minutes"].format(round(hours * 12) * 5)
    return words["queue_hours"].format(hours)


def _no_moves(plan: Plan, words: Mapping[str, str]) -> str:
    """Why nobody needs to move: every truck is made, or moving people would not help."""
    until = _hhmm(plan["until"].astimezone(BANGKOK))
    if plan["missed_before"]:
        return words["moves_no_help"].format(f"{plan['missed_before']:,}", until)
    return words["moves_on_time"].format(until)


def queue_message(
    floor: Floor, waits: Waiting, plan: Plan, as_of: datetime, board_url: str | None, lang: str = "th"
) -> Message:
    """Every parcel in the hub by where it is now, so the rows add up to the shift card's total.

    A long queue is not a reason to move people when every truck is still made, so whether the card
    points to the moves is the planner's answer, the same one the moves card gives.
    """
    words, role = WORDS[lang], ROLE_IN[lang]
    hours = {r: _hours(floor, r) for r in ROLES}
    empty = [r for r in ROLES if hours[r] == float("inf")]
    body = [_title(words["queue_title"])]
    if empty:
        body.append(_t(words["queue_nobody"].format(role[empty[0]]), color=RED, wrap=True))
    elif not plan["moves"]:
        body.append(_t(_no_moves(plan, words), color=MUTE, wrap=True))
    for r in ROLES:
        heads, timed = floor["heads"].get(r, 0), 0 < hours[r] < float("inf")
        people = words["queue_people"].format(heads)
        said = words["queue_time"].format(heads, _so_long(hours[r], words)) if timed else people
        if 0 < hours[r] < 1 / 12:
            said = words["queue_soon"].format(heads)
        n = words["pieces"].format(f"{floor['queues'].get(r, 0):,}")
        body += [_rule(), _row(role[r], n), _t(said, "xs", RED if r in empty else MUTE, margin="xs", wrap=True)]
        if r == "induct" and (on_belt := waits["to_sort"] - sum(floor["queues"].values())) > 0:
            body += [_rule(), _row(words["queue_belt"], words["pieces"].format(f"{on_belt:,}"), wide=5)]
    body += [
        _rule(),
        _row(words["queue_ready"], words["pieces"].format(f"{waits['to_load']:,}"), wide=5),
        _t(words["queue_ready_means"], "xs", MUTE, margin="xs", wrap=True),
    ]
    if any(0 < h < float("inf") for h in hours.values()):
        body += [_rule(), _t(words["queue_note"], "xxs", FAINT, wrap=True)]
    buttons = [
        *([_button(_says(ASKS[lang]["moves"], words["who"]), main=True)] if plan["moves"] else []),
        *_to_board(board_url, words["open"]),
    ]
    alt = ", ".join(f"{role[r]} {floor['queues'].get(r, 0):,}" for r in ROLES)
    return _card(body, f"{words['queue_title']}: {alt}", lang, as_of, buttons)


def confirmed_message(message: str, approved_at: datetime) -> Message:
    """A message exactly as the lead confirmed it on the board, with when that was."""
    at = _hhmm(approved_at.astimezone(BANGKOK))
    return {"type": "text", "text": f"{message}\n\nหัวหน้ากะยืนยันเมื่อ {at} น. · ข้อมูลจำลอง"[:TEXT_MAX]}


class RightNow(TypedDict):
    """What only matters while the shift is still running."""

    to_sort: int  # of the parcels in the hub, not sorted yet
    at_risk: int  # trucks in the next three hours that look likely to miss their cut-off


def report_message(report: Summary, board_url: str | None, right_now: RightNow | None = None) -> Message:
    """The shift so far, or the whole shift once it has ended, as one card. Thai only, like the summary behind it."""
    as_of = report["as_of"].astimezone(BANGKOK)
    start = _hhmm(report["shift_start"].astimezone(BANGKOK))
    ended = as_of >= report["shift_end"].astimezone(BANGKOK)
    period = f"{start}–{_hhmm(report['shift_end'].astimezone(BANGKOK))}"
    title = f"สรุปกะ {period}" if ended else f"กะ {period} ถึงตอนนี้"
    late, gone = report["late_trucks"], report["dispatched"]
    # what was here when the shift began, counted back so that the numbers below add up
    before = report["backlog"] + gone - report["received"]
    if report["received"] or gone or ended:
        flow = [
            *([_row("ค้างมาก่อนกะนี้", f"{before:,} ชิ้น")] if before > 0 else []),
            _row("เข้ามาในกะนี้", f"{report['received']:,} ชิ้น" if report["received"] or ended else "ยังไม่มี"),
            _row("ออกไปกับรถแล้ว", f"{gone:,} ชิ้น" if gone or ended else "ยังไม่มี"),
        ]
    else:  # the first minutes of a shift: three rows would only say the total below again
        flow = [_t(f"ตั้งแต่ {start} ยังไม่มีของเข้าหรือออก", color=MUTE, wrap=True)]
    body: list[dict[str, Any]] = [
        _title(title),
        _rule(),
        *flow,
        _rule(),
        _row("อยู่ในศูนย์" if ended else "อยู่ในศูนย์ตอนนี้", f"{report['backlog']:,} ชิ้น"),
    ]
    if right_now:
        on_trucks = report["queues"]["unload"]
        body += [
            _row("· บนรถเข้า รอขนลง", f"{on_trucks:,} ชิ้น", wide=5),
            _row("· ขนลงแล้ว รอคัด", f"{max(0, right_now['to_sort'] - on_trucks):,} ชิ้น", wide=5),
            _row("· คัดแล้ว รอขึ้นรถ", f"{max(0, report['backlog'] - right_now['to_sort']):,} ชิ้น"),
        ]
    body += [
        _rule(),
        _row("รถที่ออกไปแล้ว ช้ากว่าแผน", f"{len(late)} เที่ยว" if late else "ไม่มี", RED if late else INK, wide=6),
    ]
    if right_now:
        risky = right_now["at_risk"]
        body.append(_row("รถใน 3 ชม.ที่น่าจะไม่ทันรอบ", f"{risky} คัน" if risky else "ไม่มี", RED if risky else INK, wide=6))
    if report["full_trucks"]:
        body.append(_row("รถเต็ม ของขึ้นไม่หมด", f"{len(report['full_trucks'])} เที่ยว", RED))
    if report["staffing_gaps"]:
        # who was moved in since is the next row's to say
        body.append(_row("คนมาไม่ครบ", "\n".join(gap.split(" (")[0] for gap in report["staffing_gaps"])))
    if report["moves"]:
        body.append(_row("ย้ายคนไปแล้ว", list_moves(report["moves"], "th")))
    if late:
        body.append(_rule())
    for truck in late[:SHOWN_TRUCKS]:
        why = "; ".join(c["text"] for c in truck["causes"]) or "ข้อมูลที่มีไม่ได้บอกสาเหตุ"
        head = f"รถไป{truck['destination']} ช้า {truck['late_minutes']} นาที"
        body += [_t(head, weight="bold", wrap=True), _t(why, "xs", MUTE, wrap=True, margin="xs")]
    if len(late) > SHOWN_TRUCKS:
        body.append(_t(WORDS["th"]["more_trucks"].format(len(late) - SHOWN_TRUCKS), "xs", FAINT))
    alt = f"{title}: เข้า {report['received']:,} ออก {report['dispatched']:,} ค้าง {report['backlog']:,} ชิ้น"
    alt += f" รถออกช้า {len(late)} เที่ยว"
    see = [_button(_says(ASKS["th"]["risk"], "ดูรถเสี่ยง"), main=True)] if right_now and right_now["at_risk"] else []
    return _card(body, alt, "th", as_of, [*see, *_to_board(board_url, WORDS["th"]["open"])])


def _mentioned(message: dict[str, Any]) -> bool:
    return any(m.get("isSelf") for m in (message.get("mention") or {}).get("mentionees", []))


def _without_mentions(message: dict[str, Any]) -> str:
    """The text with every @mention cut out, so "@sortdesk รถคันไหนเสี่ยง" asks "รถคันไหนเสี่ยง"."""
    text: str = message.get("text", "")
    for m in sorted((message.get("mention") or {}).get("mentionees", []), key=lambda m: -m.get("index", 0)):
        start, length = m.get("index", 0), m.get("length", 0)
        text = text[:start] + text[start + length :]
    return text.strip()


def _among(text: str, known: Mapping[K, set[str]]) -> K | None:
    word = text.strip().lstrip("/").strip().rstrip("?!. ").lower()
    return next((name for name, words in known.items() if word in words), None)


def chat_id(source: dict[str, Any]) -> str:
    """Where a push to this chat goes: the group, the room, or the user."""
    return str(source.get("groupId") or source.get("roomId") or source.get("userId") or "")


def messages_for(
    event: dict[str, Any],
    ask: Asker,
    cards: Cards,
    board_url: str | None,
) -> list[Message]:
    """What to reply to one LINE event; an empty list means stay quiet.

    In a group the bot answers only when it is tagged or the message starts with "/", so it
    does not reply to every message the team sends each other.
    """
    source = event.get("source") or {}
    in_group = source.get("type") in ("group", "room")
    kind = event.get("type")
    # a new friend gets the greeting set in LINE Official Account Manager: LINE sends that one itself, so it
    # comes at once even while a free server is still waking up
    if kind == "join":
        return [_text(WORDS["th"]["hello_group"], "th")]
    if kind != "message" or not event.get("replyToken"):
        return []
    message = event.get("message") or {}
    if message.get("type") != "text":
        return [] if in_group else [_text(WORDS["th"]["only_text"], "th")]
    raw = message.get("text", "")
    if in_group and not (_mentioned(message) or raw.lstrip().startswith("/")):
        return []
    text = re.sub(r"\s+", " ", _without_mentions(message)).strip()
    if in_group:
        text = text.lstrip("/").strip()
    lang = lang_of(text) if text else "th"
    if card := _among(text, CARDS):
        return [cards(card, lang)]
    command = _among(text, COMMANDS)
    if command == "id":
        return [_text(WORDS[lang]["id"].format(chat_id(source)), lang)]
    if command:
        return [_text(WORDS[lang][command], lang)]
    who = f"line:{source.get('userId') or chat_id(source)}"
    return [answer_message(ask(text[:500], who), board_url)]
