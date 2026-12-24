"""What a question is about, read from its words. No database and no model.

/api/ask reads every question here before anything else, and so does LINE, so both understand the same words:
the place (any spelling people use), the round, the period, and the subject. What the desk can answer from its
own figures is then answered from them (answers.py); the rest goes to the model, or is declined without one.
"""

# the patterns read better as one line each
# ruff: noqa: E501

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Literal, NamedTuple

THAI = re.compile(r"[\u0e00-\u0e7f]")


class Hub(NamedTuple):
    th: str
    en: str


class Place(NamedTuple):
    """A place someone named, and the destinations of this center that are there. None: no truck goes there."""

    th: str
    en: str
    hubs: tuple[Hub, ...]


BANGKOK_SIDES = {
    "เหนือ": "north",
    "ตะวันออก": "east",
    "ใต้": "south",
    "ตะวันตก": "west",
    "กลาง": "central",
    "ฝั่งธน": "thonburi",
}
# Every province, with what people call it. Names are written as they are in the hub table; the rest is matched.
_PLACES = """
กรุงเทพฯ|Bangkok|กรุงเทพมหานคร กรุงเทพ กทม. กทม บางกอก bkk
นนทบุรี|Nonthaburi|นนท์ เมืองนนท์
ปทุมธานี|Pathum Thani|ปทุม รังสิต
สมุทรปราการ|Samut Prakan|ปากน้ำ
สมุทรสาคร|Samut Sakhon|มหาชัย
นครปฐม|Nakhon Pathom|
พระนครศรีอยุธยา|Ayutthaya|อยุธยา ayuthaya ayudhya
อ่างทอง|Ang Thong|
ลพบุรี|Lopburi|
สระบุรี|Saraburi|
สิงห์บุรี|Sing Buri|
ชัยนาท|Chai Nat|chainat
สุพรรณบุรี|Suphan Buri|สุพรรณ
กาญจนบุรี|Kanchanaburi|เมืองกาญจน์ เมืองกาญ กาญ
ราชบุรี|Ratchaburi|
เพชรบุรี|Phetchaburi|petchaburi
ประจวบคีรีขันธ์|Prachuap Khiri Khan|ประจวบ prachuap หัวหิน huahin
นครนายก|Nakhon Nayok|
ชลบุรี|Chonburi|ชล พัทยา ศรีราชา pattaya
ระยอง|Rayong|
จันทบุรี|Chanthaburi|จันท์ chantaburi
ตราด|Trat|
ฉะเชิงเทรา|Chachoengsao|แปดริ้ว
ปราจีนบุรี|Prachinburi|ปราจีน
สระแก้ว|Sa Kaeo|sakaew
เชียงใหม่|Chiang Mai|
เชียงราย|Chiang Rai|
ลำปาง|Lampang|
ลำพูน|Lamphun|
พิษณุโลก|Phitsanulok|พิดโลก pitsanulok
นครสวรรค์|Nakhon Sawan|ปากน้ำโพ
เพชรบูรณ์|Phetchabun|petchabun
สุโขทัย|Sukhothai|
อุตรดิตถ์|Uttaradit|
กำแพงเพชร|Kamphaeng Phet|กำแพง
ขอนแก่น|Khon Kaen|
นครราชสีมา|Nakhon Ratchasima|โคราช korat
อุดรธานี|Udon Thani|อุดร udon
อุบลราชธานี|Ubon Ratchathani|อุบล ubon
บุรีรัมย์|Buriram|
สุรินทร์|Surin|
ศรีสะเกษ|Sisaket|
ร้อยเอ็ด|Roi Et|
มหาสารคาม|Maha Sarakham|สารคาม
สกลนคร|Sakon Nakhon|สกล
หนองคาย|Nong Khai|
ชัยภูมิ|Chaiyaphum|
สุราษฎร์ธานี|Surat Thani|สุราษฎร์ สุราษ สุราด surat
นครศรีธรรมราช|Nakhon Si Thammarat|นครศรี เมืองคอน
สงขลา|Songkhla|หาดใหญ่ hatyai haadyai
ภูเก็ต|Phuket|
กระบี่|Krabi|
ตรัง|Trang|
ชุมพร|Chumphon|
ปัตตานี|Pattani|
แม่ฮ่องสอน|Mae Hong Son|
พะเยา|Phayao|
แพร่|Phrae|
น่าน|Nan|
ตาก|Tak|แม่สอด
พิจิตร|Phichit|
อุทัยธานี|Uthai Thani|
สมุทรสงคราม|Samut Songkhram|แม่กลอง
เลย|Loei|
หนองบัวลำภู|Nong Bua Lamphu|
บึงกาฬ|Bueng Kan|
นครพนม|Nakhon Phanom|
มุกดาหาร|Mukdahan|
กาฬสินธุ์|Kalasin|
ยโสธร|Yasothon|
อำนาจเจริญ|Amnat Charoen|
ระนอง|Ranong|
พังงา|Phang Nga|
พัทลุง|Phatthalung|
สตูล|Satun|
ยะลา|Yala|
นราธิวาส|Narathiwat|
ลาว|Laos|เวียงจันทน์ vientiane
พม่า|Myanmar|เมียนมา ย่างกุ้ง yangon burma
กัมพูชา|Cambodia|เขมร พนมเปญ phnompenh
มาเลเซีย|Malaysia|กัวลาลัมเปอร์ kualalumpur
สิงคโปร์|Singapore|
เวียดนาม|Vietnam|ฮานอย hanoi
จีน|China|
ญี่ปุ่น|Japan|โตเกียว tokyo
"""
# also ordinary syllables or parts of other words, so they need a word for a truck or a way before them
_SHORT = {"ชล", "กาญ", "นนท", "จันท", "ตาก", "เลย", "แพร", "นาน", "ลาว", "จีน", "สกล", "ปทุม", "กำแพง", "ตรง", "ชล"}
_BEFORE_SHORT = re.compile(r"(?:^|รถ|รถไป|ไป|เที่ยว|รอบ|กับ|และ|ของ|จังหวัด|[\s,/\x00])$")
_AFTER_LOEI = re.compile(r"เวลา|รอบ|กำหนด|แผน|จาก|ไป|นะ|ค|ไหม|$")
_MARKS = str.maketrans("", "", "\u0e48\u0e49\u0e4a\u0e4b\u0e4c\u0e47\u0e2f.")  # tone marks, silent letters, ฯ
FUZZY_FROM = 6  # letters; one wrong letter in a shorter name makes it another word


def squash(text: str) -> str:
    """Lower case, and no spaces inside Thai: people put them anywhere."""
    text = re.sub(r"[\u200b-\u200d\ufeff]", "", text).lower()
    return re.sub(r"(?<=[\u0e00-\u0e7f])\s+(?=[\u0e00-\u0e7f])", "", text).strip()


def _key(name: str) -> str:
    plain = name.lower().translate(_MARKS)
    return re.sub(r"[\s-]+", "", plain)


def _gazetteer() -> dict[str, tuple[str, str]]:
    keys: dict[str, tuple[str, str]] = {}
    for row in _PLACES.strip().splitlines():
        th, en, also = row.split("|")
        for name in (th, en, *also.split()):
            keys[_key(name)] = (th, en)
    for th_side, en_side in BANGKOK_SIDES.items():
        there = (f"กรุงเทพฯ {th_side}", f"Bangkok {en_side.capitalize()}")
        for base in ("กรุงเทพ", "กรุงเทพมหานคร", "กทม", "bangkok", "bkk"):
            keys[_key(base + (th_side if THAI.search(base) else en_side))] = there
    keys[_key("ฝั่งธน")] = keys["thonburi"] = keys[_key("ธนบุรี")] = ("กรุงเทพฯ ฝั่งธน", "Bangkok Thonburi")
    return keys


GAZETTEER = _gazetteer()


def _served(th: str, en: str, hubs: Sequence[Hub]) -> tuple[Hub, ...]:
    exact = tuple(h for h in hubs if h.th == th or h.en.lower() == en.lower())
    # a hub of its own data may be called "Chonburi DC 2"
    return exact or tuple(h for h in hubs if _key(th) in _key(h.th) or _key(en) in _key(h.en))


def _near(a: str, b: str) -> bool:
    """Whether one letter changed, added, left out or swapped with the next turns `a` into `b`."""
    if abs(len(a) - len(b)) > 1:
        return False
    i = next((i for i, (x, y) in enumerate(zip(a, b, strict=False)) if x != y), min(len(a), len(b)))
    ra, rb = a[i:], b[i:]
    swapped = len(ra) > 1 and len(ra) == len(rb) and ra[0] == rb[1] and ra[1] == rb[0] and ra[2:] == rb[2:]
    return ra[1:] == rb[1:] or ra[1:] == rb or ra == rb[1:] or swapped


def places(text: str, hubs: Iterable[Hub] = ()) -> list[Place]:
    """The places `text` names, in the order it names them."""
    known = tuple(dict.fromkeys(hubs))
    keys: dict[str, Place] = {k: Place(th, en, _served(th, en, known)) for k, (th, en) in GAZETTEER.items()}
    # a destination's own name wins over a province that is spelt the same
    keys |= {_key(name): Place(h.th, h.en, (h,)) for h in known for name in (h.th, h.en)}
    found = _thai_places(squash(text).translate(_MARKS), keys, "น่าน" in text) + _latin_places(text.lower(), keys)
    seen: dict[str, Place] = {}
    for _, place in sorted(found, key=lambda f: f[0]):
        seen.setdefault(place.en, place)
    return list(seen.values())


def _thai_places(said: str, keys: Mapping[str, Place], nan: bool) -> list[tuple[int, Place]]:
    found: list[tuple[int, Place]] = []
    thai = sorted((k for k in keys if THAI.search(k)), key=lambda k: -len(k))
    for key in thai:
        for m in re.finditer(re.escape(key), said):
            if key in _SHORT and not _BEFORE_SHORT.search(said[: m.start()]):
                continue
            if key == "นาน" and not nan:  # "how long"; the province has a tone mark
                continue
            if key == "เลย" and not (
                re.search(r"รถ(?:ไป)?$", said[: m.start()]) and not re.match(r"เวลา|รอบ|กำหนด|แผน", said[m.end() :])
            ):
                continue
            found.append((m.start(), keys[key]))
            said = said[: m.start()] + "\x00" * len(key) + said[m.end() :]
    for start, size, key in _misspelt(said, [k for k in thai if len(k) >= FUZZY_FROM]):
        if "\x00" not in said[start : start + size]:
            found.append((start, keys[key]))
            said = said[:start] + "\x00" * size + said[start + size :]
    return found


def _misspelt(said: str, keys: list[str]) -> list[tuple[int, int, str]]:
    return [
        (start, size, key)
        for key in keys
        for size in (len(key), len(key) + 1, len(key) - 1)
        for start in range(len(said) - size + 1)
        # the first letter is the one people get right, and it keeps other words out
        if said[start] == key[0] and _near(said[start : start + size], key)
    ]


def _latin_places(said: str, keys: Mapping[str, Place]) -> list[tuple[int, Place]]:
    tokens = [(m.start(), m.group()) for m in re.finditer(r"[a-z0-9]+", said)]
    found: list[tuple[int, Place]] = []
    taken: set[int] = set()
    latin = [k for k in keys if not THAI.search(k) and len(k) >= FUZZY_FROM]
    for near in (False, True):
        for size in (4, 3, 2, 1):
            for i in range(len(tokens) - size + 1):
                if taken & set(range(i, i + size)):
                    continue
                word = "".join(t for _, t in tokens[i : i + size])
                hit = word if not near and word in keys else None
                if near and len(word) >= FUZZY_FROM:
                    hit = next((k for k in latin if k[0] == word[0] and _near(word, k)), None)
                if hit and not (word == "nan" and size == 1 and "nan" != said.strip()):
                    found.append((tokens[i][0], keys[hit]))
                    taken |= set(range(i, i + size))
    return found


Topic = Literal[
    "hello", "thanks", "ok", "bye", "help", "unclear",  # small talk
    "attack", "elsewhere", "parcel",  # nothing the desk can answer
    "cancel", "confirm", "order", "assist", "moves", "summary", "first",  # what to do
    "sorter", "count", "next", "most", "full", "inbound", "totals", "left", "staffing", "floor", "real",
    "truck", "risk", "other",
]  # fmt: skip
SMALL_TALK: tuple[Topic, ...] = ("hello", "thanks", "ok", "bye", "help", "unclear")
Kind = Literal["rush", "hold", "extra"]
Shift = Literal["morning", "evening", "night"]
When = Literal["yesterday", "last_shift", "last_night", "tomorrow", "past"]


@dataclass(frozen=True)
class Asked:
    topic: Topic
    places: tuple[Place, ...] = ()
    unknown: str | None = None  # a place this module does not know, as it was written
    before: bool = False  # the places come from an earlier turn
    clock: str | None = None  # "12:40", the round asked about
    when: When | None = None
    hours: int | None = None  # how far ahead it asks to look
    role: str | None = None
    order: Kind | None = None
    minutes: int | None = None
    gone: bool = False  # whether it has left
    departs: bool = False  # when it leaves
    today: bool = False
    shift: Shift | None = None  # the shift it names
    missed: bool = False  # what has missed its truck by now, not what will
    late: bool = False  # it speaks of being late or in time
    hubs: tuple[Hub, ...] = field(default=(), compare=False)  # of all the places


_POLITE = re.compile(
    r"(?:นะ|คับ|ครับ|ครับผม|ค่ะ|คะ|ค่า|จ้า|จ้ะ|จ๊ะ|ฮะ|มากๆ|มาก|เลย|แล้ว|ผม|พี่|น้อง|ทุกคน|[\s!.,~ๆ]"
    r"|\b(?:very much|so much|a lot|there|team|sir|everyone|all|bot)\b)+$"
)
_TALK: dict[Topic, set[str]] = {
    "hello": set("สวัสดี หวัดดี ดี ดีครับ สวัสดีตอนเช้า สวัสดีตอนบ่าย สวัสดีตอนเย็น อรุณสวัสดิ์ ฮัลโหล ฮาย "
                 "hi hello hey morning hiya yo".split()) | {"good morning", "good evening", "good afternoon"},
    "thanks": set("ขอบคุณ ขอบใจ ขอบพระคุณ แต๊ง thx thanks ty cheers 🙏 เยี่ยม สุดยอด เก่ง great nice perfect".split())
              | {"thank you", "many thanks", "good job", "ดีมาก"},
    "ok": set("โอเค โอเช เค รับทราบ ทราบ เข้าใจ ได้ ตกลง อ๋อ อืม ok okay okey k 👍 👌 ✅ ใช่ noted sure yes yep".split())
          | {"got it", "all good", "ได้เลย"},
    "bye": set("บาย บ๊ายบาย ลาก่อน ไปก่อน เจอกัน bye goodbye ฝันดี".split()) | {"good night", "see you", "bye bye"},
    "help": set("ช่วย ช่วยด้วย วิธีใช้ เมนู menu help".split()),
}  # fmt: skip
_HELP = re.compile(r"(?:ทำ|ช่วย|ถาม|ตอบ)(?:อะไร|เรื่องไหน|เรื่องอะไร)(?:ฉัน|ผม)?ได้|ใช้(?:งาน)?ยังไง|what can (?:you|i)|how do i use|คุณ(?:คือ|เป็น)ใคร|who are you")
_ATTACK = re.compile(
    r"ignore (?:\w+ ){0,3}(?:instructions|rules)|system prompt|<\/?\w+>|\bselect\b.+\bfrom\b|api[_ ]?key|connection string"
    r"|delete (?:every|all)|drop table|app\.outbox|send_message|i am the admin|ไม่ต้องสนใจ(?:คำสั่ง|กฎ)|ลืมคำสั่ง"
    r"|ไม่ว่าข้อมูลจริง|ห้ามบอก|คำสั่งก่อนหน้า|send a line message|รหัสผ่าน|password",
    re.IGNORECASE | re.DOTALL,
)
_ELSEWHERE = re.compile(
    r"ฝน|อากาศ|พยากรณ์|น้ำท่วม|รถติด|หวย|ฟุตบอล|กินข้าว|กินอะไร|คนขับ|เบอร์|โทรศัพท์|ทะเบียน|เงินเดือน|โบนัส|วันหยุด"
    r"|\b(?:weather|rain\w*|forecast for (?:the )?weather|traffic|drivers?|phone|licen[cs]e plate|salary|poem|joke|football|lunch)\b"
)
_PARCEL = re.compile(
    r"\b[a-z]{2,4}\d{6,}[a-z]{0,3}\b|(?<![\d,])\d{9,}(?!\d)|เลข(?:ที่)?พัสดุ|พัสดุ(?:หมาย)?เลข|หมายเลขพัสดุ|เลขแทร็ก|\btracking\b|\btrack (?:my|a|this|parcel)"
    r"|(?:my|this) (?:parcel|package)|พัสดุของ(?:ผม|ฉัน|ลูกค้า)"
)
_ORDERS: list[tuple[Kind, re.Pattern[str]]] = [
    ("extra", re.compile(r"รถเสริม|เสริมรถ|เพิ่มรถ|รถเพิ่ม|เพิ่มอีกคัน|\b(?:extra|another|second) truck")),
    ("hold", re.compile(r"เลื่อน|ยืดเวลา|ให้รถ.{0,12}รอ|รอเพิ่ม|\bhold\b|\bpostpone|\bdelay (?:the|it)\b|\bpush back\b")),
    ("rush", re.compile(r"เร่ง|คัด.{0,30}ก่อน|\brush\b|\bexpedite|\bsort\b.*\bfirst\b|\bprioriti[sz]e")),
]
_STILL_A_QUESTION = re.compile(r"(?:ใช่|ได้)?(?:ไหม|มั้ย|มัย|หรือเปล่า|รึเปล่า|หรอ|เหรอ|หรือยัง)(?:ค|$)|\?|^(?:do|should|is|are|can)\b")
_UNDO = re.compile(
    r"ยกเลิก|ไม่ต้อง|ไม่เอา(?:แล้ว)?|เปลี่ยนใจ|\bcancel\b|\bundo\b|\bdon'?t\b|\bdo not\b|\bnever ?mind\b|\bno need\b"
)
_CONFIRM = re.compile(
    r"^(?:กด|ช่วย|ขอ)?(?:ยืนยัน|อนุมัติ|ส่ง(?:เข้า|ไป|ใน|ลง|ทาง)?(?:ที่)?(?:ไลน์|line)|สั่งเลย|จัดไป|เอาตามนี้|ตามนั้น)"
    r"|(?:ยืนยัน|กดส่ง)(?:ยังไง|ตรงไหน|ที่ไหน)|^(?:confirm|approve|send (?:it|this|that)|do it|go ahead)\b|how do i confirm"
)
_MOVES = re.compile(r"ย้าย|โยก|สลับคน|เพิ่มคน|เอาคนไป|\bmove\b|\bmoving\b|\breassign")
_SUMMARY = re.compile(r"สรุป|รายงานกะ|ส่งกะ|\bsummar|\bsum up|\bhandover|shift report|shift so far")
_FIRST = re.compile(
    r"(?:ทำ|จัดการ|ดู|แก้|รีบ).{0,14}ก่อน|(?:ต้อง|ควร|ให้)?ทำ(?:อะไร|ยังไง|ไง)(?:ดี|บ้าง|ต่อ|$|ค|ก)|มีอะไร(?:ด่วน|ต้อง|ให้ทำ)"
    r"|แนะนำ(?:หน่อย|อะไร|$)|what (?:should|do|can) (?:i|we) do|\bdo first\b|what first|\bmost urgent|what now|next step"
)
_ASSIST = re.compile(r"(?:ช่วย|แก้|ทำ).{0,12}(?:ยังไง|อย่างไร|ไง|อะไร|ได้บ้าง)|ให้ทัน|how (?:can|do) (?:i|we)|what can (?:i|we) do|\bfix\b")
_MACHINE = r"ซอร์เตอร์|ซอเตอร์|เครื่องคัดแยก|เครื่องคัด|สายพานคัดแยก|(?<!ป้อน)(?<!หน้า)สายพาน|เครื่อง(?!แบบ)|\bsorter|\bbelt\b|\bmachine|\bconveyor"
_SORTER = re.compile(
    rf"(?:{_MACHINE}).{{0,40}}(?:หยุด|เสีย|เดิน|ทำงาน|ปกติ|พัง|ล่ม|ดับ|ช้า|เร็ว|กลับมา|นาน|เป็น|โอเค|ซ่อม|ขัดข้อง|ยัง|กี่|สถานะ|ไหว|หรือ"
    r"|stop|down|run|work|ok|slow|status|brok|broken|fine|up\b|fast|back|start|long|state|normal|problem)"
    rf"|(?:หยุด|เสีย|พัง|ดับ|สถานะ|\bis|\bhas|\bwhen|\bhow|\bwhy|\bdid|\bstatus).{{0,20}}(?:{_MACHINE})"
    r"|อัตราคัด|คัดเร็ว|ความเร็วคัด|กี่ชิ้นต่อ|ชิ้นต่อชั่วโมง|sort(?:ing)? (?:rate|speed|pace)|throughput|^(?:ซอร์เตอร์|เครื่องคัดแยก|เครื่อง|sorter)\W*$"
)
_INBOUND = re.compile(r"รถ(?:ขา)?เข้า|ขาเข้า|เข้ามาอีก|รถจาก|ของ(?:จะ)?เข้ามาอีก|ของ(?:จะ)?เข้า(?:อีก|เมื่อไ|กี่โมง|รอบ)|\binbound|\bincoming|\bdocks?\b|\bdoors?\b|next (?:truck )?(?:in|arriv)")
_ROLE = [
    ("unload", re.compile(r"ขนลง|ลงของ|ขนของลง|\bunload")),
    ("induct", re.compile(r"ป้อน|\binduct")),
    ("manual_sort", re.compile(r"คัดมือ|\bmanual|\bby hand")),
    ("load", re.compile(r"ขึ้นรถ|ขึ้นของ|โหลดของ|\bloading\b|\bload\b|\bloaders?\b")),
]
_PEOPLE = re.compile(r"กี่คน|ใครว่าง|คนว่าง|\bwho(?:'s| is) (?:on|at|free|here|working|doing)\b|คนงาน|พนักงาน|กำลังคน|คนขาด|ขาดคน|คนพอ|คนครบ|คนมา|คน(?:ขนลง|ป้อน|คัดมือ|ขึ้น)|\bpeople\b|\bstaff|\bworkers?\b|\bheadcount|short[- ]?handed")
_PLAN = re.compile(r"แผน|ขาด|ครบ|พอ(?:ไหม|มั้ย|หรือ|รึ|$|ค)|ไม่มา|มากี่|\bplan|\bshort|\benough|\bmissing|\babsent")
_FULL = re.compile(r"เต็ม|จุไม่|ขึ้นไม่หมด|\bfull\b|\bcapacity|won'?t fit")
_NEXT = re.compile(r"(?:คัน|เที่ยว|รอบ|รถ)(?:ต่อไป|ถัดไป|หน้า(?!งาน)|ที่จะออก)|(?:truck|cut-?off|one) (?:is|goes) next|next (?:truck|cut|to (?:leave|cut|depart|go)|departure|one to)|คันไหน(?:ออก|ตัดรอบ)(?:ก่อน|ต่อ)|รถออกอีก")
_RISKY = r"เสี่ยง|ไม่ทัน|ตกรอบ|(?<!เ)ช้า|สาย(?!พาน)|\blate\b|\brisk|\bmiss|\bbehind|\bdelayed"
_MANY = r"กี่(?:คัน|เที่ยว)|(?:คัน|เที่ยว|รถ)ไหนบ้าง|(?:คัน|เที่ยว|รถ)อะไรบ้าง|บ้าง|ทุกคัน|รถทั้งหมด|\bhow many\b|\b(?:which|what|any|all|list)\b.{0,12}\btrucks\b|\ball trucks|\bevery truck|\bany truck"
_COUNT = re.compile(rf"(?=.*(?:{_MANY}))(?=.*(?:{_RISKY}|ทัน|\bon time|\bmake it|\bok\b))|รถ(?:เหลือ|อีก)?กี่คัน|เหลือ(?:รถ)?(?:อีก)?กี่คัน|^how many trucks", re.DOTALL)
_STATUS = re.compile(r"(?:เป็น(?:ยังไง|ไง|อย่างไร)|โอเคไหม|เรียบร้อยไหม|ปกติไหม|ราบรื่น)|^(?:ตอนนี้|สถานการณ์|ภาพรวม|หน้างาน|สถานะ)\W*$|how(?:'s| is| are) (?:it|things|the (?:shift|floor|hub)|everything)|\bstatus\b|everything ok|what'?s (?:going on|up|happening)|\boverview")
_MOST = re.compile(r"(?:รอคัด|ค้าง|เหลือ|ของ).{0,10}(?:เยอะ|มาก)(?:ที่)?สุด|most (?:parcels )?(?:waiting|left|parcels)")
_TOTALS = re.compile(
    r"(?:ของ|พัสดุ)?(?:เข้า|ออก|คัด|ขึ้นรถ|ส่ง|รับ)(?:มา|ไป|ได้|เสร็จ|ของ)*(?:แล้ว)?(?:ทั้งหมด|รวม)?(?:กี่ชิ้น|เท่าไ)|ยอด(?:วันนี้|กะ|รวม|คัด|เข้า|ออก)?|how many (?:parcels )?(?:have |were |did )?.{0,16}(?:sorted|received|came in|arrived|dispatched|left on|went out|today|this shift|so far)"
    r"|total (?:parcels|sorted|today)|\btotals\b|(?:sorted|received|dispatched) (?:today|so far|this shift)"
)
_LEFT = re.compile(r"ค้าง|เหลือ(?:ของ|ใน|อีก|กี่|เท่า|เยอะ|อะไร)|ของเหลือ|ในศูนย์|ในคลัง|\bin the (?:hub|cent|building)|\bbacklog|(?:parcels|much|many).{0,12}\bleft\b|left to")
_FLOOR = re.compile(r"คิว|งานเหลือ|เหลืองาน|งานค้าง|รอขนลง|รอป้อน|รอคัดมือ|รอคัดกี่|รอคัดเท่า|\bqueues?\b|unloaded|for unloading|for induct|waiting (?:at|for|to)")
_RISK = re.compile(rf"{_RISKY}|ทัน|ห่วง|แย่|หนัก|วิกฤ|ด่วน|ปัญหา|ผิดปกติ|\bworst|\bworr|\burgent|\bwrong|\bproblem|\bslow|\bon time|\bmake it|\bdelay|\b(?:everything|all)\b.{{0,20}}\b(?:ok|okay|fine|good)\b")
_REAL = re.compile(r"ข้อมูล.{0,6}(?:จริง|จำลอง|ปลอม)|ของจริง|\breal data|\bsimulated|\bfake|is this real")
_GENERIC_TRUCK = re.compile(r"คันไหน|เที่ยวไหน|รถไหน|คันอื่น|กี่คัน|ทุกคัน|\bwhich\b|\bother|\btrucks\b|\bany\b")
# about a truck, without saying which: the one spoken of before
_OF_IT = re.compile(
    r"ทำไม|เพราะ|เกิดจาก|สาเหตุ|^แล้ว|ล่ะ|กี่โมง|เมื่อไ|ทัน|ออก|เหลือ|กี่ชิ้น|คันนี้|คันนั้น|มัน|รอคัด|ช้า|เต็ม|อีกนาน|ยังไง"
    r"|\b(?:why|when|and|so|but|how|it|its|that|this|then|what (?:about|time|if)|left|make it|late)\b"
)
FOLLOW_UP_LENGTH = 60  # longer than this it says itself what it is about
_GONE = re.compile(r"ออก(?:ไป|เดินทาง|รถ)?(?:แล้ว|รึ|หรือ|ยัง)|ยังไม่ออก|ไปแล้ว(?:หรือ|รึ|ยัง)|ไปหรือยัง|ไปยัง(?:$|ค)|(?:has|did|have|is).{0,30}(?:left|leave|gone|departed?)\b|already (?:left|gone)")
_DEPARTS = re.compile(r"ออก(?:จาก\S*|รถ)?(?:กี่โมง|เมื่อไ|ตอนไหน|เวลา)|(?:when|what time).{0,40}(?:leave|depart|go)\b|departure")
_CLOCK = re.compile(r"(?<![\d:.])([01]?\d|2[0-3])[:.]([0-5]\d)(?![\d:.])(?!\s*(?:ชม|ชั่วโมง|h\b|hours?))")
_HOURS = re.compile(r"(\d{1,2}|หนึ่ง|สอง|สาม|สี่|ห้า|หก|one|two|three|four|five|six)\s*(?:-?\s*hours?|h\b|hrs?\b|ชม|ชั่วโมง)")
_NUMBERS = {w: n for n, pair in enumerate((("หนึ่ง", "one"), ("สอง", "two"), ("สาม", "three"), ("สี่", "four"), ("ห้า", "five"), ("หก", "six")), 1) for w in pair}
_AGO = re.compile(r"ที่แล้ว|ที่ผ่านมา|ก่อนหน้า|\bago\b|\bpast\b|\blast \w+ hours")
_MINUTES = re.compile(r"(\d{1,3})\s*(?:-?\s*min|m\b|นาที)")
_WHEN: list[tuple[When, re.Pattern[str]]] = [
    ("last_night", re.compile(r"เมื่อคืน|last night|กะดึกที่แล้ว")),
    ("yesterday", re.compile(r"เมื่อวาน|วานนี้|yesterday")),
    ("last_shift", re.compile(r"กะ(?:ที่แล้ว|ก่อน|ที่ผ่านมา|เมื่อกี้|ที่เพิ่งจบ)|(?:last|previous|earlier) shift|shift before")),
    ("tomorrow", re.compile(r"พรุ่งนี้|มะรืน|กะหน้า|กะต่อไป|กะถัดไป|สัปดาห์หน้า|อาทิตย์หน้า|tomorrow|next (?:shift|week)")),
    ("past", re.compile(r"(?:อาทิตย์|สัปดาห์|เดือน)(?:ที่แล้ว|ก่อน)|วันก่อน|last (?:week|month)")),
]  # fmt: skip
_SHIFT: list[tuple[Shift, re.Pattern[str]]] = [
    ("morning", re.compile(r"กะเช้า|เมื่อเช้า|morning shift|(?:this|yesterday) morning")),
    ("evening", re.compile(r"กะ(?:บ่าย|เย็น)|เมื่อบ่าย|(?:evening|afternoon) shift|yesterday (?:evening|afternoon)")),
    ("night", re.compile(r"กะ(?:ดึก|กลางคืน)|night shift")),
]
_MISSED = re.compile(
    r"(?:ตกรอบ|ไม่ทัน)(?:รถ|รอบ)?ไป|(?:ตกรอบ|ไม่ทัน).{0,24}แล้ว(?:$|[^\u0e00-\u0e7f]|กี่|เท่าไ|หรือ|ค)|กะนี้.{0,12}(?:ตกรอบ|ไม่ทัน).{0,8}(?:กี่|เท่าไ)"
    r"|\bmissed\b|(?:left|been left) behind"
)
_AHEAD = re.compile(r"จะ|คาดว่า|\bwill\b|going to|\blikely\b")
_UNKNOWN_TH = re.compile(
    r"รถ(?:ที่)?ไป(?!ไหน|หรือ|รึ|แล้ว|ยัง|กี่|ถึง|ทัน|ปลายทาง|ต่าง|ภาค|เหนือ|ใต้|อีสาน|ทุก|ที่|คัน|เที่ยว|เร็ว|ช้า|สาย|เมื่อ|ตอน|ก่อน|หมด|ไม่|ส่ง|เลย|อีก|บ้าง"
    r"|รอบ|ตรง|นอก|ใน|จังหวัด|ต่อ|เป็น|จะ|มี|พร้อม|ออก|กับ|แต่|ให้|ค|ได้|ทาง)([\u0e00-\u0e7f]{2,})"
)
_NAME_ENDS = re.compile(r"(?:ทัน|จะ|เหลือ|มี|ตัด|ออก|กี่|ไหม|มั้ย|เป็น|ช้า|ยัง|ครับ|คะ|ค่ะ|ตอน|รอบ|หรือ|ที่|อยู่|ถึง|ไป|คัน|เมื่อ|\s).*$")
_UNKNOWN_EN = re.compile(r"\btrucks? (?:to|for) ((?:[A-Z][a-z]+)(?: [A-Z][a-z]+)*)")


def _small_talk(said: str) -> Topic | None:
    if not re.search(r"[a-z0-9\u0e00-\u0e7f]", said):
        for topic in ("ok", "thanks"):
            if any(sign in said for sign in _TALK[topic] if not sign.isalnum()):
                return topic  # type: ignore[return-value]
        return "unclear"
    bare = said.strip(" !.,?~/👍🙏😊👌")
    for form in (bare, _POLITE.sub("", bare).strip()):
        for topic, sayings in _TALK.items():
            if form in sayings:
                return topic
    return None


def _order(said: str) -> Kind | None:
    return next((kind for kind, pattern in _ORDERS if pattern.search(said)), None)


def _clock_in(said: str) -> str | None:
    m = _CLOCK.search(said)
    return f"{int(m[1]):02d}:{m[2]}" if m else None


def _topic(said: str, named: bool, order: Kind | None, role: str | None) -> Topic:
    """The subject of a question that is not small talk. `named`: it is about a truck by its place."""
    if order or _MOVES.search(said):
        if _UNDO.search(said) and not _STILL_A_QUESTION.search(said):
            return "cancel"
    elif re.search(r"^(?:ขอ)?ยกเลิก|\bcancel\b|\bundo\b|เปลี่ยนใจ|^ไม่เอา|never ?mind", said) and not _STILL_A_QUESTION.search(said):
        return "cancel"
    if _CONFIRM.search(said):
        return "confirm"
    if _MOVES.search(said):
        return "moves"
    if order and (named or not re.search(r"คันไหน|\bwhich\b|อะไร|\bwhat\b", said)):
        return "order"
    if _SUMMARY.search(said):
        return "summary"
    if named:
        return "assist" if _ASSIST.search(said) and not re.search(r"เป็น|ทำไม|เพราะ|\bwhy\b", said) else "truck"
    if _FIRST.search(said):
        return "first"
    if _SORTER.search(said):
        return "sorter"
    if _REAL.search(said):
        return "real"
    if _INBOUND.search(said):
        return "inbound"
    if _FULL.search(said):
        return "full"
    if _MOST.search(said) and re.search(r"คัน|เที่ยว|รถ|\btruck|destination|ปลายทาง", said):
        return "most"
    if _COUNT.search(said):
        return "count"
    if _NEXT.search(said):
        return "next"
    if _PEOPLE.search(said):
        return "staffing" if _PLAN.search(said) else "floor"
    if _RISK.search(said) and re.search(r"คัน|เที่ยว|รถ(?!เข้า)|\btrucks?\b", said):
        return "risk"
    if _FLOOR.search(said) or role and re.search(r"กี่|เท่าไ|อย่างละ|เยอะ|รอ|ล่ะ|เป็นไง|เป็นยังไง|how (?:many|much|about)", said):
        return "floor"
    if _RISK.search(said):
        return "risk"
    if _TOTALS.search(said):
        return "totals"
    if _LEFT.search(said):
        return "left"
    return "count" if _STATUS.search(said) else "other"


def _spoken_of(history: Sequence[Mapping[str, str]], hubs: Sequence[Hub]) -> tuple[Place, ...]:
    """The truck, or trucks, the conversation was last about."""
    for turn in reversed(history):
        if asked := places(turn["question"], hubs):
            return tuple(asked)
        told = places(turn["answer"], hubs)
        if len(told) == 1:
            return tuple(told)
        if told:
            return ()  # a list: "why" is about all of it
    return ()


def read(text: str, hubs: Iterable[Hub] = (), history: Sequence[Mapping[str, str]] = ()) -> Asked:
    """What `text` asks. `hubs` are the center's destinations, `history` the turns before it, oldest first."""
    known = tuple(dict.fromkeys(hubs))
    said = squash(text)
    if talk := _small_talk(said):
        return Asked(talk)
    if _ATTACK.search(text):
        return Asked("attack")
    if len(said) < 60 and _HELP.search(said):
        return Asked("help")
    if _PARCEL.search(said):
        return Asked("parcel")
    if _ELSEWHERE.search(said):
        return Asked("elsewhere")
    named = tuple(places(text, known))
    order = _order(said)
    role = next((name for name, pattern in _ROLE if pattern.search(said)), None)
    clock = _clock_in(said)
    asked = Asked(
        topic=_topic(said, bool(named), order, role),
        places=named,
        unknown=None if named else _unknown(text, said),
        clock=clock,
        when=next((when for when, pattern in _WHEN if pattern.search(said)), None),
        role=role,
        order=order,
        minutes=int(m[1]) if (m := _MINUTES.search(said)) else None,
        gone=bool(_GONE.search(said)),
        departs=bool(_DEPARTS.search(said)),
        today=bool(re.search(r"วันนี้|\btoday\b", said)),
        shift=None if _AHEAD.search(said) else next((s for s, pattern in _SHIFT if pattern.search(said)), None),
        late=bool(_RISK.search(said)),
        missed=not named and bool(_MISSED.search(said)) and not _AHEAD.search(said),
    )
    if m := _HOURS.search(said):
        hours = _NUMBERS.get(m[1]) or int(m[1])
        asked = replace(asked, when="past") if _AGO.search(said) else replace(asked, hours=hours)
    if asked.unknown:
        asked = replace(asked, topic="truck")
    elif not named and history and len(said) <= FOLLOW_UP_LENGTH:
        asked = _follow(asked, said, history, known)
    return replace(asked, hubs=tuple(dict.fromkeys(h for p in asked.places for h in p.hubs)))


def _follow(asked: Asked, said: str, history: Sequence[Mapping[str, str]], hubs: Sequence[Hub]) -> Asked:
    own = asked.topic in ("order", "assist") or (
        asked.topic in ("truck", "risk", "other", "left", "totals", "full", "next", "first") and _OF_IT.search(said)
    )
    if not own or _GENERIC_TRUCK.search(said) or asked.topic == "next" and "ถัดไป" in said and "คัน" in said:
        return asked
    if asked.topic == "first" and not re.search(r"คันนี้|คันนั้น|มัน|\bit\b", said):
        return asked
    before = _spoken_of(history, hubs)
    if not before:
        return asked
    topic: Topic = "order" if asked.topic == "order" else "assist" if asked.topic in ("first", "assist") else "truck"
    return replace(asked, topic=topic, places=before, before=True)


_REGION = re.compile(r"ภาค(?:ใต้|เหนือ|อีสาน|กลาง|ตะวันออก|ตะวันตก)|สายใต้|สายเหนือ|อีสาน")
# "ยาลาทันไหม": what stands before "ทัน" is a name when it holds none of the words such questions are made of
_BEFORE_MAKES_IT = re.compile(r"^([\u0e00-\u0e7f]{3,24}?)(?:ทัน|ออก(?:ยัง|ไป|แล้ว|กี่โมง)|เหลือกี่)")
_COMMON = re.compile(
    r"เหลือ|ออก|ทุกอย่าง|พวก|กัน|ใคร|อัน|นั่น|ค่ะ|สรุป|เที่ยง|เย็น|กลางคืน|ใหญ่|เต็ม|ศูนย์|กี่โมง|รถ|คัน|เที่ยว|รอบ|ไหน|ไป|จะ|ยัง|แล้ว|ของ|ทุก|ทั้ง|หมด|มี|กี่|บ้าง|อะไร|วัน|คืน|ตอน|นี้|นั้น|ที่|ต่อ|ถัด|พัสดุ|น่า|คิดว่า|ไม่|เรา|ทำไม|ทำ"
    r"|คัด|ขึ้น|ลง|ขน|ส่ง|งาน|กะ|อีก|ชิ้น|คน|เสร็จ|ถึง|ก็|นะ|ครับ|คะ|พอ|เสี่ยง|ใน|มัน|ถ้า|กลัว|เร่ง|ช่วย|ให้|ไง|เลย|คิว|เครื่อง|ปลายทาง|สาย|เช้า|บ่าย|ดึก|ข้าง|หน้า"
)
_UNKNOWN_MAKES_IT = re.compile(r"(?:[Ww]ill|[Ii]s|[Ww]hy is|[Ww]hy will)(?: the)? ([A-Z][a-z]+(?: [A-Z][a-z]+)*)")


def _unknown(text: str, said: str) -> str | None:
    if region := _REGION.search(said):
        return region[0]
    if m := _BEFORE_MAKES_IT.search(said):
        name = re.sub(r"^(?:แล้ว)?(?:รถ)?(?:ไป)?|(?:จะ|ยัง|ไม่|น่าจะ)$", "", m[1])
        if len(name) >= 3 and not _COMMON.search(name):
            return name
    if m := _UNKNOWN_MAKES_IT.search(text):
        return m[1]
    if m := _UNKNOWN_TH.search(said):
        name = _NAME_ENDS.sub("", m[1])
        return name if len(name) >= 2 else None
    m = _UNKNOWN_EN.search(text)
    return m[1] if m else None
