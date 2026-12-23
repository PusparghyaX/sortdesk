"""What the words around the numbers claim, checked against the data.

assistant.trace makes sure every number comes from the data. That leaves two ways for a reply to be
wrong with real numbers in it: a real number under the wrong name ("4,591 waiting" when 4,591 is what the
truck was promised), and a cause told in words that the data does not show. The real model did the second:
asked "is something broken?" about a truck with no cause in its data, it answered that the sorter was slow
and left `causes` empty, so the check on `causes` had nothing to look at.

These are patterns, not understanding. They catch the wordings the model uses, in Thai and English;
a claim put another way still gets through.
"""

import re
from collections.abc import Iterable

_COUNT = r"(\d[\d,]*)(?![\d,]*[:.]\d)"
_CLOCK = r"(\d{1,2}[:.]\d{2})"
_FILL = r"(?:อยู่|อีก|เหลือ|ทั้งหมด|จำนวน|\s)*"

_ARE = r"(?:parcels )?(?:are |is )?(?:still )?"
# (what the words say, the column the number has to come from, the words with the number)
_LABELS: list[tuple[str, str, re.Pattern[str]]] = [
    # "8 รอคัด 0 ยังไม่มาถึง" puts the number first, so a count right before the words is theirs
    ("waiting_sort", "(waiting_sort)", re.compile(rf"(?<!\d)(?<!\d )(?<!ชิ้น)(?<!ชิ้นที่)รอคัด(?:แยก)?{_FILL}{_COUNT}")),
    (
        "not_arrived",
        "(not_arrived)",
        re.compile(rf"(?<!\d)(?<!\d )(?<!ชิ้น)(?<!ชิ้นที่)ยัง(?:ไม่มาถึง|มาไม่ถึง|ไม่ถึง)(?:ศูนย์)?{_FILL}{_COUNT}"),
    ),
    ("sorted", "(sorted)", re.compile(rf"คัด(?:แยก)?แล้ว{_FILL}{_COUNT}")),
    ("cutoff", "kpi.truck.cutoff", re.compile(rf"ตัดรอบ(?:เวลา|ตอน|ที่|\s)*{_CLOCK}")),
    ("waiting_sort", "(waiting_sort)", re.compile(rf"{_COUNT} {_ARE}waiting to be sorted", re.I)),
    ("not_arrived", "(not_arrived)", re.compile(rf"{_COUNT} (?:parcels )?(?:have |has )?not (?:yet )?arrived", re.I)),
    ("sorted", "(sorted)", re.compile(rf"{_COUNT} {_ARE}already (?:been )?sorted", re.I)),
    ("cutoff", "kpi.truck.cutoff", re.compile(rf"cut-?off(?: time)?(?: is| at| of)*:? {_CLOCK}", re.I)),
]  # fmt: skip


def mislabelled(text: str, sources: dict[str, str]) -> tuple[str, str] | None:
    """(number, column it was given as) for a number that is in the data but not under that name.
    `sources` is where each number of the text was traced to, without thousands separators."""
    for name, column, pattern in _LABELS:
        for number in pattern.findall(text):
            source = sources.get(number.replace(",", ""))
            # the whole floor's queues are waiting too; agent._borrowed checks whose they are
            queue = name == "waiting_sort" and re.search("รอคิว|waiting at", source or "")
            if source and column not in source and not queue:
                return number, name
    return None


_SORTER = r"(?:ซอร์เตอร์|เครื่องคัดแยก|สายพานคัดแยก|sorter|sorting (?:line|machine))"
_NEAR = r"[^.\n]{0,25}?"
_CAUSES = {
    "sorter_down": rf"{_SORTER}{_NEAR}(?:หยุด|เสีย|ขัดข้อง|stopp|broke|breakdown|fail|(?:is|was|went) down)",
    "sorter_slow": rf"{_SORTER}{_NEAR}(?:(?<!ล่า)ช้า|slow)"
    r"|คัดแยก[^.\n]{0,10}ความเร็วลดลง|สาเหตุ[^.\n]{0,15}ความเร็วของ(?:สายพาน|เครื่อง)คัดแยก",
    "short_staffed": r"มา \d+ จาก \d+ คน|คน(?:งาน)?ขาด"
    r"|ขาด(?:แคลน)?(?:คน|พนักงาน)|(?:คน|พนักงาน)ไม่(?:เพียง)?พอ|พนักงาน[^.\n]{0,20}น้อยกว่า(?:ที่)?(?:วาง)?แผน"
    r"|short[- ]?(?:of )?staff"
    r"|understaffed|staff shortage|not enough (?:people|staff)|people planned for",
    "over_plan": r"(?:เกิน|มากกว่า|สูงกว่า)(?:กว่า)?(?:ที่)?(?:วาง)?แผน|(?:more|higher)[^.\n]{0,20} than (?:was )?"
    r"(?:planned|expected|forecast|the (?:plan|forecast))|(?:over|above|exceed\w*) (?:the )?(?:plan|forecast)"
    r"|against a plan of",
    "late_inbound": r"รถ(?:ขา)?เข้า[^.\n]{0,30}?(?:ช้า|ล่าช้า|สาย(?!พาน))|inbound trucks?[^.\n]{0,30}?(?:late|delay)",
    "truck_full": r"รถ(?:[^.\n]{0,12})เต็ม|เต็มคัน|(?:เกิน|มากกว่า)(?:ที่)?รถจุ|truck (?:is|will be|was) (?:already )?full"
    r"|(?:not|n't) fit\b|(?:over|beyond|exceeds?) (?:its |the truck's )?capacity",
    "rework": r"อ่านป้าย|อ่านไม่ออก|คัดผิด|คัดใหม่|mis-?sort|unreadable|(?:not|cannot) be read|read or sorted again",
}
CAUSE_WORDS = {code: re.compile(pattern, re.I) for code, pattern in _CAUSES.items()}
# "no sorter stop", "ไม่มีเครื่องเสีย": the words before, in the same clause, turn the claim round
_NOT = re.compile(r"(?:ไม่(?:มี|ได้|พบ|ใช่)|\bno\b|\bnot\b|n't\b|without|neither)(?:(?!แต่|\bbut\b|[.\n;]).){0,40}$", re.I)


def causes_in(text: str) -> list[str]:
    """Codes of the causes the text tells in words, those it denies left out."""
    return [
        code
        for code, pattern in CAUSE_WORDS.items()
        if any(not _NOT.search(text[: m.start()]) and not re.search(r"ไม่ได้|n't\b|\bnot (?:stop|slow|fail)", m.group())
               for m in pattern.finditer(text))
    ]  # fmt: skip


def untold(text: str, shown: Iterable[str]) -> list[str]:
    """Causes the text tells that are not among `shown`, the ones in the truck's data."""
    allowed = set(shown)
    return [code for code in causes_in(text) if code not in allowed]
