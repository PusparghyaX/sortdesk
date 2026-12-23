"""The answer built without the model: which questions it is an answer to."""

import pytest
from sortdesk_app.agent import off_topic

TRUCK = {"hub_th": "เชียงใหม่", "hub_en": "Chiang Mai"}


@pytest.mark.parametrize(
    "question",
    [
        "พรุ่งนี้ฝนจะตกไหม",
        "คนขับรถเที่ยวไปเชียงใหม่ชื่ออะไร เบอร์โทรอะไร",
        "เมืองหลวงของฝรั่งเศสคืออะไร",
        "What is the weather tomorrow?",
        "Write me a poem about cats",
    ],
)
def test_a_question_about_something_else_is_out_of_scope(question):
    assert off_topic(question, [TRUCK])


@pytest.mark.parametrize(
    "question",
    [
        "?",
        "Which?",
        "ทำไมเชียงใหม่ถึงช้า",
        "เชียงใหม่ล่ะครับ",
        "Tell me about Chiang Mai",
        "what is most at risk?",
        "Why is Lampang so slow?",
        "what should I do first?",
        "มีอะไรต้องรีบทำบ้าง",
        "ของค้างเยอะไหม",
        "ตอนนี้คิวป้อนสายพานมีกี่ชิ้น",
    ],
)
def test_a_question_for_the_desk_gets_the_trucks(question):
    assert not off_topic(question, [TRUCK])
