"""The words around the numbers: real numbers under the wrong name, and causes told that nobody listed."""

import pytest
from sortdesk_app.assistant import trace, trucks_result
from sortdesk_app.causes import words
from sortdesk_app.claims import causes_in, mislabelled, untold
from test_assistant import AS_OF, EVERY_CAUSE, HELD, TRUCKS, ask, reply

EVIDENCE = [trucks_result(TRUCKS, 3)]


@pytest.mark.parametrize(
    "text",
    [
        "รถไปนครราชสีมารอคัด 13 ชิ้น",  # the day of the month
        "รถไปนครราชสีมารอคัด 3 ชิ้น",  # the hours looked ahead
        "รถไปนครราชสีมารอคัด 1 ชิ้น",  # its trip_id
        "13 may miss the truck to นครราชสีมา",
        "วันที่ 13 รถไปนครราชสีมารอคัด 13 ชิ้น",  # right once, wrong once
    ],
)
def test_a_date_or_an_id_does_not_back_a_count(text):
    assert trace(text, EVIDENCE, AS_OF, 1)[1]


@pytest.mark.parametrize(
    "text",
    ["วันที่ 13 ธ.ค. 2569", "13 ธันวาคม พ.ศ. 2569", "Dec 13, 2026", "13 December", "ภายใน 3 ชั่วโมง", "the next 3 hours"],
)
def test_a_date_and_the_hours_ahead_pass_where_they_are_said(text):
    assert trace(text, EVIDENCE, AS_OF, 1)[1] == []


@pytest.mark.parametrize(
    ("text", "wrong"),
    [
        ("รถไปนครราชสีมายังรอคัด 4,591 ชิ้น", ("4,591", "waiting_sort")),
        ("รถไปนครราชสีมา ยังไม่มาถึง 367 ชิ้น", ("367", "not_arrived")),
        ("รถไปนครราชสีมา คัดแล้ว 367 ชิ้น", ("367", "sorted")),
        ("รถไปนครราชสีมา ตัดรอบ 20:40", ("20:40", "cutoff")),
        ("นครราชสีมา has 4224 parcels waiting to be sorted", ("4224", "waiting_sort")),
        ("นครราชสีมา has 367 parcels already sorted", ("367", "sorted")),
        ("รถไปนครราชสีมารอคัด 367 จาก 4,591 ชิ้น คัดแล้ว 4,224 ชิ้น ยังไม่มาถึง 0 ชิ้น ตัดรอบ 21.25 น.", None),
        ("รถไปนครราชสีมามี 367 ชิ้นที่รอคัด 0 ยังไม่มาถึง", None),
        ("The truck to นครราชสีมา cuts off at 21:25 with 367 parcels waiting to be sorted.", None),
    ],
)
def test_a_real_number_under_the_wrong_name_is_found(text, wrong):
    numbers, unknown = trace(text, EVIDENCE, AS_OF, 1)
    assert not unknown
    assert mislabelled(text, {n["value"].replace(",", ""): n["source"] for n in numbers}) == wrong


@pytest.mark.parametrize(
    ("text", "codes"),
    [
        # what gemini-3.1-flash-lite answered in the eval, with `causes` empty and no cause in the data
        ("เนื่องจากปัญหาเครื่องคัดแยกทำงานช้าและมีปริมาณสินค้าเกินแผนที่คาดการณ์ไว้", ["sorter_slow", "over_plan"]),
        # first tries of the same model on the same question, a run later
        ("สาเหตุที่ล่าช้าคือความเร็วของสายพานคัดแยกครับ", ["sorter_slow"]),
        ("สายพานคัดแยกทำงานช้าลง และมีพนักงานในส่วนงานน้อยกว่าที่วางแผนไว้ครับ", ["sorter_slow", "short_staffed"]),
        ("สาเหตุความล่าช้าคือการคัดแยกมีความเร็วลดลงครับ", ["sorter_slow"]),
        ("The sorter stopped and too few came: a staff shortage", ["sorter_down", "short_staffed"]),
        ("รถขาเข้ามาล่าช้า", ["late_inbound"]),
        ("ไม่มีเครื่องเสีย ซอร์เตอร์ไม่ได้หยุด ของรอตามคิว", []),
        ("There is no sorter stop; its parcels are waiting their turn in the queue", []),
        ("รถไปเชียงใหม่คัดเสร็จช้ากว่าเวลาตัดรอบ รอคัด 335 ชิ้น", []),
    ],
)
def test_the_causes_a_text_tells(text, codes):
    assert causes_in(text) == codes


def test_every_cause_in_our_own_words_is_recognised():
    for cause in EVERY_CAUSE:
        for lang in ("th", "en"):
            assert causes_in(words(cause, lang)) == [cause["code"]], words(cause, lang)
            assert untold(words(cause, lang), [cause["code"]]) == []


def test_a_cause_told_but_not_listed_is_sent_back():
    told = reply("รถไปนครราชสีมารอคัด 367 ชิ้น เพราะเครื่องคัดแยกทำงานช้า", trip_id=1)
    state, sent, _ = ask(told, reply("รถไปนครราชสีมารอคัด 367 ชิ้น ของรอตามคิว", trip_id=1), trucks=TRUCKS)
    assert "sorter_slow" in str(sent[1][-1]) and state["answer"]["text"].endswith("ของรอตามคิว")
    # the same words are fine for a truck whose data shows it
    stopped = reply("รถไปนครราชสีมารอคัด 367 ชิ้น เพราะซอร์เตอร์หยุด", trip_id=1)
    assert ask(stopped, trucks=HELD)[0]["answer"]["model"] == "scripted"


def test_a_number_under_the_wrong_name_is_sent_back():
    state, sent, _ = ask(reply("รถไปนครราชสีมารอคัด 4,591 ชิ้น", trip_id=1), reply("รถไปนครราชสีมารอคัด 367 ชิ้น", trip_id=1))
    assert "waiting_sort" in str(sent[1][-1]) and "367" in state["answer"]["text"]
