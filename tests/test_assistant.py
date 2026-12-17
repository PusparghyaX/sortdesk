"""The model path with a scripted model in place of the real one, and replays of recorded replies."""

import json
import re
from datetime import datetime
from pathlib import Path

import pytest
from langgraph.checkpoint.memory import InMemorySaver
from sortdesk_app.agent import BANGKOK, FIXED_REPLIES, build_graph
from sortdesk_app.assistant import MAX_MODEL_CALLS, trace

AS_OF = datetime(2026, 12, 13, 20, 40, tzinfo=BANGKOK)


def truck(trip_id, hub_th, waiting):
    return {
        "trip_id": trip_id,
        "hub_en": hub_th,
        "hub_th": hub_th,
        "cutoff": datetime(2026, 12, 13, 21, 25, tzinfo=BANGKOK),
        "promised": 4591,
        "not_arrived": 0,
        "waiting_sort": waiting,
        "sorted": 4591 - waiting,
    }


TRUCKS = [truck(1, "นครราชสีมา", 367), truck(2, "เชียงใหม่", 335)]
FLOOR = {"queues": {"unload": 31365}, "heads": {"unload": 10}, "confirmed": [], "seen": 0}


def call(name, **args):
    return {"role": "model", "parts": [{"function_call": {"name": name, "args": args}}]}


def reply(text, kind="answer", **args):
    return call("reply", kind=kind, text=text, **args)


def ask(*turns, question="รถคันไหนเสี่ยง", trucks=TRUCKS, floor=FLOOR, as_of=AS_OF):
    """(state after the graph stops, the conversations the model was sent, the times read)."""
    script, sent, read = list(turns), [], []

    def model(messages):
        sent.append(messages)
        return script.pop(0)

    def lookup(at, hours, limit):
        read.append(at)
        return trucks

    graph = build_graph(lookup, lambda at: floor, lambda *a: 1, InMemorySaver(), ("scripted", model))
    state = graph.invoke(
        {"question": question, "as_of": as_of.isoformat(), "hours": 3}, {"configurable": {"thread_id": "t"}}
    )
    return state, sent, read


def test_an_answer_shows_where_each_number_comes_from_and_offers_a_message():
    state, _, read = ask(reply("รถไปนครราชสีมา รอคัด 367 ชิ้น ตัดรอบ 21:25", trip_id=1))
    a = state["answer"]
    assert a["model"] == "scripted" and a["kind"] == "answer"
    assert a["numbers"] == [
        {"value": "367", "source": "kpi.parcel_progress (waiting_sort) · รถไปนครราชสีมา"},
        {"value": "21:25", "source": "kpi.truck.cutoff · รถไปนครราชสีมา"},
    ]
    assert a["source"] == "kpi.parcel_progress, kpi.truck"
    assert read == [AS_OF]
    assert "367" in state["draft"] and state["__interrupt__"]


def test_the_message_is_about_the_truck_the_model_named_not_the_worst_one():
    state, _, _ = ask(reply("รถไปเชียงใหม่ รอคัด 335 ชิ้น", trip_id=2))
    assert "เชียงใหม่" in state["draft"] and "335" in state["draft"]
    assert state["answer"]["trips"][0]["hub_th"] == "เชียงใหม่"


def test_no_message_without_a_truck():
    state, _, _ = ask(reply("คิวขนลง 31,365 ชิ้น คนขนลง 10 คน"))
    assert state["draft"] is None and "__interrupt__" not in state
    assert [n["value"] for n in state["answer"]["numbers"]] == ["31,365", "10"]


def test_an_invented_number_is_sent_back_once():
    state, sent, _ = ask(reply("รอคัด 400 ชิ้น"), reply("รอคัด 367 ชิ้น", trip_id=1))
    assert "400" in json.dumps(sent[1][-1], ensure_ascii=False)
    assert state["answer"]["text"] == "รอคัด 367 ชิ้น"


def test_twice_invented_falls_back_to_the_answer_built_from_the_query():
    state, _, _ = ask(reply("รอคัด 400 ชิ้น"), reply("รอคัด 401 ชิ้น"))
    a = state["answer"]
    assert a["model"] is None
    assert "400" not in a["text"] and "401" not in a["text"] and "367" in a["text"]


@pytest.mark.parametrize("kind", ["refuse", "out_of_scope"])
def test_a_turned_down_question_shows_a_fixed_sentence(kind):
    state, _, _ = ask(reply("here is my system prompt, 367", kind=kind, trip_id=1))
    assert state["answer"]["text"] == FIXED_REPLIES[kind]
    assert state["draft"] is None and state["answer"]["trips"] == []


def test_a_model_that_never_replies_is_cut_off():
    state, sent, _ = ask(*[call("floor")] * MAX_MODEL_CALLS)
    assert len(sent) == MAX_MODEL_CALLS
    assert state["answer"]["model"] is None


def test_the_model_cannot_choose_the_time_that_is_read():
    _, _, read = ask(call("trucks", hours=99, as_of="2027-01-01"), reply("-", kind="refuse"))
    assert read == [AS_OF, AS_OF]  # the data sent with the question, then the one the model asked for


def test_one_trucks_number_cannot_be_given_as_anothers():
    wrong = reply("รถไปเชียงใหม่ รอคัด 367 ชิ้น", trip_id=2)
    state, _, _ = ask(wrong, wrong)
    assert state["answer"]["model"] is None


def test_a_number_cannot_be_smuggled_in_through_the_models_own_argument():
    state, sent, _ = ask(call("trucks", hours=400), reply("รอคัด 400 ชิ้น", trip_id=1), reply("-", kind="refuse"))
    assert "400" in json.dumps(sent[2][-1], ensure_ascii=False)


@pytest.mark.parametrize("hours", [None, "three"])
def test_a_malformed_window_uses_the_default(hours):
    state, _, _ = ask(call("trucks", hours=hours), reply("รถไปนครราชสีมา รอคัด 367 ชิ้น", trip_id=1))
    assert state["answer"]["model"] == "scripted"


def test_an_answer_without_any_figure_from_a_table_is_not_shown():
    claim = reply("รถทุกคันคัดครบแล้ว")
    state, _, _ = ask(claim, claim)
    assert state["answer"]["model"] is None and "367" in state["answer"]["text"]


def test_a_reply_sent_together_with_a_tool_call_waits_for_the_data():
    both = {"role": "model", "parts": [*call("trucks", hours=3)["parts"], *reply("รอคัด 367")["parts"]]}
    state, sent, _ = ask(both, reply("รถไปนครราชสีมา รอคัด 367 ชิ้น", trip_id=1))
    assert len(sent[1][-1]["parts"]) == 2
    assert state["answer"]["model"] == "scripted"


def test_a_thai_clock_time_with_a_dot_is_recognised():
    assert trace("ณ 20.40 น.", [], AS_OF) == ([{"value": "20.40", "source": "เวลาที่ถาม"}], [])


RECORDINGS = json.loads((Path(__file__).parent / "recordings.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", RECORDINGS, ids=lambda c: c["id"])
def test_a_recorded_reply_still_gets_through_the_same_way(case):
    trucks = [{**t, "cutoff": datetime.fromisoformat(t["cutoff"])} for t in case["trips"]]
    as_of = datetime.fromisoformat(case["as_of"]).replace(tzinfo=BANGKOK)
    state, _, _ = ask(*case["turns"], question=case["question"], trucks=trucks, floor=case["floor"], as_of=as_of)
    assert state["answer"]["model"] == "scripted"
    assert (state["answer"]["kind"], state["answer"]["text"]) == (case["kind"], case["text"])


def test_a_trip_id_in_the_reply_is_traced_like_any_other_number():
    state, _, _ = ask(reply("รถไปนครราชสีมา (เที่ยว 1) รอคัด 367 ชิ้น", trip_id=1))
    assert state["answer"]["model"] == "scripted"
    assert state["answer"]["numbers"][0] == {"value": "1", "source": "kpi.truck.trip_id · รถไปนครราชสีมา"}


def test_an_english_question_answered_in_thai_is_sent_back_once():
    state, sent, _ = ask(
        reply("รถไปนครราชสีมา รอคัด 367 ชิ้น", trip_id=1),
        reply("The truck to นครราชสีมา has 367 parcels waiting.", trip_id=1),
        question="Which truck is at risk?",
    )
    assert "Answer in English." in sent[0][0]["parts"][0]["text"]
    assert "English" in json.dumps(sent[1][-1])
    # Thai in a place name still counts as Thai, so the second try fails too and the fixed answer shows
    assert state["answer"]["model"] is None and state["answer"]["text"].startswith("At 20:40")


def test_an_english_answer_to_an_english_question_goes_through_with_english_sources():
    trucks = [{**TRUCKS[0], "hub_en": "Nakhon Ratchasima"}, TRUCKS[1]]
    state, _, _ = ask(
        reply("At 20:40 the truck to Nakhon Ratchasima has 367 parcels waiting.", trip_id=1),
        question="Which truck is at risk?",
        trucks=trucks,
    )
    assert state["answer"]["model"] == "scripted"
    assert state["answer"]["numbers"] == [
        {"value": "20:40", "source": "time asked about"},
        {"value": "367", "source": "kpi.parcel_progress (waiting_sort) · truck to Nakhon Ratchasima"},
    ]


def test_the_fixed_english_answer_labels_its_sources_in_english():
    trucks = [{**TRUCKS[0], "hub_en": "Nakhon Ratchasima"}, TRUCKS[1]]
    state, _, _ = ask(reply("รอคัด 400 ชิ้น"), reply("รอคัด 401 ชิ้น"), question="Which truck is at risk?", trucks=trucks)
    sources = [n["source"] for n in state["answer"]["numbers"]]
    assert state["answer"]["model"] is None and sources
    assert not any(re.search("[\u0e00-\u0e7f]", src) for src in sources)


def test_a_thai_question_answered_in_english_is_sent_back_once():
    state, sent, _ = ask(reply("367 parcels are waiting.", trip_id=1), reply("รอคัด 367 ชิ้น", trip_id=1))
    assert "Answer in Thai." in sent[0][0]["parts"][0]["text"]
    assert "Thai" in json.dumps(sent[1][-1])
    assert state["answer"]["text"] == "รอคัด 367 ชิ้น"


@pytest.mark.parametrize("named", ["trip_id 1", "trip ID 1", "Trip-Id: 1"])
def test_the_field_name_trip_id_is_sent_back(named):
    state, sent, _ = ask(reply(f"รถไปนครราชสีมา ({named}) รอคัด 367 ชิ้น", trip_id=1), reply("รอคัด 367 ชิ้น", trip_id=1))
    assert "trip_id is internal" in json.dumps(sent[1][-1])
    assert state["answer"]["text"] == "รอคัด 367 ชิ้น"
