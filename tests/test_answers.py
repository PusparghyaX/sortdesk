"""The answers made without a model: about what was asked, honest about the rest. Then against a loaded database."""

from datetime import datetime, timedelta

import psycopg
import pytest
from conftest import told_by
from sortdesk_app import answers, api, causes, clock, handover
from sortdesk_app.agent import BANGKOK, draft_message

AT = datetime(2026, 12, 13, 20, 40, tzinfo=BANGKOK)
HELD = {"code": "rework", "parcels": 9, "facts": {}, "source": "kpi.parcel_progress"}


def truck(trip_id, th, en, minutes, **more):
    cutoff = AT + timedelta(minutes=minutes)
    base = {"promised": 900, "not_arrived": 0, "waiting_sort": 340, "sorted": 560, "on_time": "ok", "will_miss": 0}
    by = cutoff - timedelta(minutes=20)
    return {"trip_id": trip_id, "hub_th": th, "hub_en": en, "cutoff": cutoff, "sorted_by": by, **base, **more}


LATE = truck(1, "ลำปาง", "Lampang", 90, on_time="late", will_miss=120, waiting_sort=411, causes=[HELD])
SOON = truck(2, "ชลบุรี", "Chonburi", 15, waiting_sort=77)
FAR = truck(3, "ระยอง", "Rayong", 600, waiting_sort=55)
TRUCKS = [LATE, SOON, FAR]  # as trips_by_risk orders them


def told(question, trucks=TRUCKS, **more):
    return told_by(trucks, question, AT, **more)


def test_a_named_truck_is_never_answered_with_another():
    for question, here, waiting in (("ชลบุรีทันไหม", "ชลบุรี", "77"), ("Will Rayong make it?", "Rayong", "55")):
        said, draft = told(question)
        assert here in said["text"] and waiting in said["text"] and draft is None
        assert "ลำปาง" not in said["text"] and "Lampang" not in said["text"] and "เสี่ยงที่สุด" not in said["text"]
    for question in ("แม่ฮ่องสอนทันไหม", "truck to Yangon", "ยาลาทันไหม"):
        said, draft = told(question)
        assert said["trips"] == [] and draft is None and "411" not in said["text"]


def test_two_trucks_get_a_line_each():
    text = told("ชลบุรีกับลำปาง ทันไหม")[0]["text"]
    assert text.count("\n•") == 2 and text.index("ชลบุรี") < text.index("ลำปาง")


def test_the_next_truck_to_cut_off_is_the_earliest_not_the_riskiest():
    assert "ชลบุรี" in told("คันที่จะตัดรอบถัดไป")[0]["text"]
    assert "Chonburi" in told("which is the next truck to leave?")[0]["text"]


def test_how_many_are_late_is_a_number_and_a_list():
    text = told("รถกี่คันจะไม่ทัน")[0]["text"]
    assert "มีรถ 2 คัน" in text and "ตกรอบ 1 คัน" in text and "ลำปาง ไม่ทันราว 120 ชิ้น" in text


def test_several_late_trucks_come_with_the_parcels_in_all():
    also = truck(4, "ตาก", "Tak", 100, on_time="late", will_miss=30)
    assert "ตกรอบ 2 คัน รวมราว 150 ชิ้น" in told("รถกี่คันจะไม่ทัน", [LATE, also, SOON])[0]["text"]


@pytest.mark.parametrize("question", ["รถ 20:55 ทันไหม", "คัน 20:55", "will the 20:55 truck make it?", "20:55"])
def test_a_truck_named_by_its_cut_off_is_that_truck_and_not_the_riskiest(question):
    said, _ = told(question)
    assert [t["hub_en"] for t in said["trips"]] == ["Chonburi"] and "411" not in said["text"]


def test_a_time_after_talk_of_another_truck_is_the_truck_of_that_time():
    before = [{"question": "ลำปางทันไหม", "answer": "รถไปลำปาง ตัดรอบ 22:10"}]
    for question, hub in (("รถ 20:55 ทันไหม", "Chonburi"), ("รอบ 22:10 ทันไหม", "Lampang"), ("ทำไม", "Lampang")):
        assert [t["hub_en"] for t in told(question, history=before)[0]["trips"]] == [hub], question


def test_a_time_no_truck_has_is_said_and_a_time_to_be_done_by_is_not_a_truck():
    said, draft = told("รถ 20:57 ทันไหม")
    assert "ไม่มีรถตัดรอบ 20:57" in said["text"] and "ชลบุรี ตัดรอบ 20:55" in said["text"] and draft is None
    assert "ลำปาง" in told("รถคันไหนเสี่ยงก่อน 23:00")[0]["text"]


def test_the_queue_of_the_whole_center_is_the_number_on_the_page():
    floor = {"queues": {"unload": 90, "induct": 7, "manual_sort": 1}, "heads": {"unload": 4, "induct": 3},
             "confirmed": [], "seen": 0, "to_sort": 140}  # fmt: skip
    text = told("คิวตอนนี้", floor=floor)[0]["text"]
    assert "รอคัด 140 ชิ้น" in text and "บนสายพาน 42 ชิ้น" in text
    q = answers.question.read("คิวตอนนี้เป็นไง")
    assert answers.for_model(q, AT, 3, None) is None  # a model would leave the belt out


def test_a_stopped_sorter_is_said_first():
    floor = {"queues": {"unload": 5, "induct": 0, "manual_sort": 0}, "heads": {"unload": 4, "induct": 3},
             "confirmed": [], "seen": 0, "stopped_since": AT - timedelta(minutes=39)}  # fmt: skip
    since = "เครื่องคัดแยกหยุดอยู่ตั้งแต่ 20:01 (39 นาที)"
    waits = [{**t, "on_time": "stopped", "will_miss": None, "sorted_by": None} for t in TRUCKS]
    for question in ("ย้ายใคร", "รถคันไหนเสี่ยง", "คิวตอนนี้"):
        text = told(question, waits, floor=floor)[0]["text"]
        assert since in text and "ในหนึ่งชั่วโมง" not in text and "น่าจะทัน" not in text


def test_an_idle_line_is_not_called_stopped():
    idle = {**SOON, "on_time": "stopped", "will_miss": None, "sorted_by": None}
    assert "หยุด" not in told("ชลบุรีทันไหม", [idle])[0]["text"]


@pytest.mark.parametrize("question", ["ฝนตกไหม", "TH1234567890", "   ", "???", "เมืองหลวงของฝรั่งเศสคืออะไร"])
def test_what_it_cannot_answer_it_says_and_drafts_nothing(question):
    said, draft = told(question)
    assert said["kind"] == "out_of_scope" and said["trips"] == [] and draft is None


@pytest.mark.parametrize("question", ["สวัสดีครับผม", "ขอบคุณมากค่ะ", "thx", "👍", "bye", "ยกเลิกเร่งชลบุรี", "ยืนยันเลย"])
def test_small_talk_and_taking_an_order_back_draft_nothing(question):
    said, draft = told(question)
    assert said["kind"] == "answer" and said["trips"] == [] and draft is None


def test_a_hold_that_is_too_long_says_the_limit():
    said, draft = told("เลื่อนรถชลบุรี 90 นาที")
    assert "60 นาที" in said["text"] and draft is None


@pytest.mark.parametrize(("lost", "asks"), [(9, False), (10, True)])
def test_the_team_is_asked_to_rush_only_for_ten_parcels_or_more(lost, asks):
    assert bool(draft_message(AT, [{**LATE, "will_miss": lost}])) == asks


def test_a_cause_from_the_shift_before_names_that_shift():
    facts = {"role": "unload", "present": 4, "planned": 6}
    cause = {"code": "short_staffed", "parcels": 30, "facts": facts, "source": "x"}
    assert causes.words(cause, "th") == "คนขนลงมา 4 จาก 6 คนตามแผน"
    cause["facts"] = {**facts, "shift": "23:00"}
    assert causes.words(cause, "th") == "กะดึกคนขนลงมา 4 จาก 6 คนตามแผน"
    assert "in the night shift" in causes.words(cause, "en")


# ---- against a loaded database ----


@pytest.fixture(scope="module")
def last():
    try:
        with api.db.connect() as conn:
            at = api.tools.data_range(conn)[1].astimezone(BANGKOK) - timedelta(days=1)
    except psycopg.Error as exc:
        pytest.skip(f"no loaded database: {type(exc).__name__}")
    return clock.bangkok(at.replace(hour=20, minute=40, second=0, microsecond=0))


QUESTIONS = """เครื่องคัดแยกเป็นไงบ้าง|วันนี้คัดไปกี่ชิ้น|กะนี้เข้ามากี่ชิ้น|ของเหลือในศูนย์เท่าไร|รถเข้าคันต่อไปกี่โมง|คนครบไหม|คนป้อนมีกี่คน
รถคันไหนเต็ม|คันไหนรอคัดเยอะสุด|ทำอะไรก่อน|ย้ายใคร|สรุป|สรุปเมื่อวาน|กะที่แล้วเป็นไง|เมื่อคืนเครื่องหยุดไหม|เมื่อวานชลบุรีทันไหม|พรุ่งนี้มีรถไปตราดไหม
พรุ่งนี้เป็นไง|อีก 6 ชม. มีรถไหนไม่ทัน|กทม ทันไหม|ชลบุรีออกไปรึยัง|เร่งรถชลบุรี|ช่วยให้ชลบุรีทันยังไง
จ้างรถเพิ่มไปโคราช""".replace(
    "\n", "|"
).split("|")


@pytest.mark.db
@pytest.mark.parametrize("question", QUESTIONS)
def test_every_subject_can_be_answered_from_the_real_tables(last, question):
    state = {"question": question, "as_of": last.isoformat(), "hours": 3}
    said, _ = api._fixed(state)
    assert said["text"] and "None" not in said["text"]
    assert said["kind"] == ("out_of_scope" if question == "พรุ่งนี้เป็นไง" else "answer")


@pytest.mark.db
def test_a_round_past_its_cut_off_says_so_and_what_comes_next(last):
    with api.db.connect() as conn:
        gone = conn.execute(
            "select hub_th, cutoff, departed_at from kpi.truck where departed_at < %s and hub_en like 'Bangkok%%' "
            "order by departed_at desc limit 1",
            (last,),
        ).fetchone()
    at = f"{gone['cutoff'].astimezone(BANGKOK):%H:%M}"
    state = {"question": f"{gone['hub_th']} {at} ออกไปรึยัง", "as_of": last.isoformat(), "hours": 3}
    text = api._fixed(state)[0]["text"]
    assert f"ออกไปแล้วเมื่อ {gone['departed_at'].astimezone(BANGKOK):%H:%M}" in text and "รอบถัดไป" in text


@pytest.mark.parametrize(
    ("words", "at", "start"),
    [
        ("กะเช้าเมื่อวาน", "2026-12-26T14:31", "2026-12-25T07:00"),
        ("กะเช้าเมื่อวาน", "2026-12-26T02:00", "2026-12-25T07:00"),
        ("กะบ่ายเมื่อวาน", "2026-12-26T23:30", "2026-12-25T15:00"),
        ("กะดึกเมื่อวาน", "2026-12-26T14:31", "2026-12-25T23:00"),
        ("กะดึกเมื่อวาน", "2026-12-26T02:00", "2026-12-24T23:00"),  # tonight's is not over
        ("สรุปกะเช้า", "2026-12-26T14:31", "2026-12-26T07:00"),
        ("สรุปกะเช้า", "2026-12-26T15:00", "2026-12-26T07:00"),
        ("สรุปกะบ่าย", "2026-12-26T14:31", "2026-12-25T15:00"),
        ("สรุปกะเช้าที่แล้ว", "2026-12-26T14:31", "2026-12-25T07:00"),
    ],
)
def test_a_shift_is_the_newest_of_its_name_unless_an_earlier_day_is_said(words, at, start):
    when = datetime.fromisoformat(at).replace(tzinfo=BANGKOK)
    q = answers.question.read(words)
    ask = answers.Ask(q, words, when, 3, "th", None)
    begins, ends = answers._period_of(ask, q.shift)
    assert f"{begins:%Y-%m-%dT%H:%M}" == start and ends - begins == timedelta(hours=8)
    assert answers.for_model(q, when, 3, None) is None


@pytest.mark.db
def test_what_the_chat_says_missed_is_what_the_handover_counts(last):
    def figures(at):
        with api.db.connect(at) as conn:
            return handover.read(conn, at)["figures"]

    def said(question):
        return api._fixed({"question": question, "as_of": last.isoformat(), "hours": 3})[0]["text"]

    morning = figures(last.replace(hour=15, minute=0) - timedelta(days=1, microseconds=1))["missed"]
    now = figures(last)["missed"]
    text = said("กะเช้าเมื่อวานตกรอบกี่ชิ้น").split("\n")
    assert text[:2] == ["กะเช้าเมื่อวาน (07:00–15:00)", f"ของตกรอบ {morning:,} ชิ้น" if morning else "ไม่มีของตกรอบ"]
    first = said("กะนี้ตกรอบไปแล้วกี่ชิ้น").split("\n")[0]
    assert (f"ของตกรอบไปแล้ว {now:,} ชิ้น" if now else "ยังไม่มีของตกรอบ") in first
