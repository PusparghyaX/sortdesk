"""The 13 Dec 20:40 scene in a real browser, from the question to the confirmed move.

The page, the API, the graph, the outbox and the read-only role are real. Two things are
stood in: the model replies are the recorded ones (never a live call), and the queues,
heads and trucks are the values the loaded 13 Dec data gave at 20:40, so the scene is the
same on CI's light two weeks of data.
"""

import json
import os
import re
import socket
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path

import psycopg
import pytest
import uvicorn
from conftest import PASSWORD
from langgraph.checkpoint.memory import InMemorySaver
from playwright.sync_api import Page, expect, sync_playwright
from sortdesk_app import api
from sortdesk_app.agent import BANGKOK, build_graph
from sortdesk_app.planner import NOTHING_COMING

pytestmark = [pytest.mark.db, pytest.mark.e2e]

SCENE = next(r for r in json.loads((Path(__file__).parent / "recordings.json").read_text("utf-8")) if r["id"] == "t01")
ANSWERED = next(t for t in SCENE["trips"] if t["hub_th"] in SCENE["text"])  # the truck the recorded reply is about
ADMIN_DSN = os.environ.get("SORTDESK_DSN", "postgresql://postgres:postgres@localhost:5432/sortdesk")
EVENING_END = datetime(2026, 12, 13, 22, 59, tzinfo=BANGKOK)  # the last minute of the shift the scene is in


def unavailable(reason: str):
    """A missing database is a skip on a laptop but a failure on CI, where the browser test must run."""
    if os.environ.get("CI"):
        pytest.fail(reason)
    pytest.skip(reason)


def replay(turns):
    left: list = []

    def model(messages):
        if len(messages) == 1:  # a new question starts the recording again
            left[:] = turns
        return left.pop(0)

    return model


@pytest.fixture(scope="module")
def site():
    with pytest.MonkeyPatch.context() as patch:
        times = ("cutoff", "sorted_by")
        trips = [
            {k: datetime.fromisoformat(v) if k in times and v else v for k, v in t.items()} for t in SCENE["trips"]
        ]
        patch.setattr(api.tools, "queues", lambda conn, as_of: SCENE["floor"]["queues"])
        patch.setattr(api.tools, "heads", lambda conn, as_of: SCENE["floor"]["heads"])
        # one truck that four people at the belt just make; the plan still fills the belt from manual sort
        due = {"cutoff": datetime(2026, 12, 13, 21, 40, tzinfo=BANGKOK), "waiting": 367, "ahead": 6000}
        patch.setattr(api.tools, "outlook", lambda conn, as_of: {**NOTHING_COMING, "trucks": [due]})
        scene_graph = build_graph(
            lambda as_of, hours, limit: trips[:limit],
            api._staffing,
            lambda *args: api._queue(*args),  # looked up per call, so a test can watch it
            InMemorySaver(),
            ("replay", replay(SCENE["turns"])),
            api._outlook,
        )
        patch.setattr(api, "graph", scene_graph)
        try:
            with api.db.connect() as conn:
                if api.tools.confirmed_moves(conn, EVENING_END):
                    unavailable("the 13 Dec evening shift already has a confirmed move; the scene needs it empty")
        except psycopg.Error as exc:
            unavailable(f"no database with the app schema: {type(exc).__name__}")
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        server = uvicorn.Server(uvicorn.Config(api.app, host="127.0.0.1", port=port, log_level="warning"))
        thread = threading.Thread(target=server.run, daemon=True)
        thread.start()
        deadline = time.monotonic() + 10
        while not server.started:
            if not thread.is_alive() or time.monotonic() > deadline:
                pytest.fail("the app did not start")
            time.sleep(0.05)
        yield f"http://127.0.0.1:{port}"
        server.should_exit = True
        thread.join(timeout=10)


@pytest.fixture(scope="module")
def browser():
    with sync_playwright() as p:
        chromium = p.chromium.launch(args=["--no-sandbox"])  # the container runs as root
        yield chromium
        chromium.close()


@pytest.fixture
def page(browser, site):
    page = browser.new_page()
    page.goto(site)
    page.wait_for_load_state("networkidle")  # the list of queued messages is loaded
    set_time(page, "2026-12-13T20:40")
    yield page
    page.close()


@pytest.fixture
def outbox(site, monkeypatch):
    """Counts what the page queues and removes exactly those rows afterwards (the app's roles cannot delete)."""
    made: list[int] = []
    real_queue = api._queue

    def queue(thread_id, message, effect):
        made.append(real_queue(thread_id, message, effect))
        return made[-1]

    monkeypatch.setattr(api, "_queue", queue)
    try:
        admin = psycopg.connect(ADMIN_DSN, autocommit=True)
    except psycopg.Error as exc:
        unavailable(f"cannot reach the database as the loader: {type(exc).__name__}")

    class Outbox:
        def queued(self):
            return admin.execute("select count(*) from app.outbox where outbox_id = any(%s)", (made,)).fetchone()[0]

        def moves(self):
            rows = admin.execute(
                "select moves from app.outbox where outbox_id = any(%s) and moves is not null", (made,)
            )
            return rows.fetchall()

    yield Outbox()
    admin.execute("delete from app.outbox where outbox_id = any(%s)", (made,))
    admin.close()


def set_time(page: Page, moment: str):
    """Picks the day and types the clock in the time control's popover, as a person would."""
    day, clock = moment.split("T")
    page.get_by_role("button", name="เลือกวันและเวลา").click()
    page.get_by_role("group", name="วัน").get_by_role("button", name=re.compile(rf"^{int(day[8:])} ")).click()
    page.fill("#as_of", clock)
    page.press("#as_of", "Enter")
    page.keyboard.press("Escape")
    trigger = page.get_by_role("button", name="เลือกวันและเวลา")
    expect(trigger).to_contain_text(clock)
    # faster than a person, a test would act while the popover still hands back the focus and the figures load
    expect(trigger).to_be_focused()
    expect(page.get_by_role("slider")).to_have_attribute("aria-valuetext", re.compile(rf"^{clock} \d"), timeout=20_000)


QUESTION = "รถเที่ยวไหนเสี่ยงออกไม่ทันรอบ เพราะอะไร"
MOVES = "ควรย้ายใครไปจุดไหนตอนนี้"


def ask(page: Page, question: str = QUESTION):
    """Asks in the assistant panel: words about moving people get the plan, a summary request the summary."""
    page.fill("#ask-question", question)
    page.click("#ask-go")


def chat(page: Page):
    return page.locator("#ask-result")


def test_a_free_question_is_answered_in_the_chat_and_sends_nothing(page, outbox):
    ask(page)
    expect(chat(page)).to_contain_text(ANSWERED["hub_th"], timeout=20_000)
    expect(chat(page)).to_contain_text(str(ANSWERED["waiting_sort"]))
    expect(chat(page).get_by_role("status")).to_be_hidden()  # the answer replaced the loading line
    assert outbox.queued() == 0


def test_a_rejected_draft_leaves_the_outbox_empty(page, outbox):
    ask(page, MOVES)
    approval = page.locator("#ask-approval")
    expect(approval).to_be_visible(timeout=20_000)
    assert outbox.queued() == 0  # nothing leaves while it waits for the lead
    approval.get_by_role("button", name="ยกเลิก", exact=True).click()
    expect(chat(page)).to_contain_text("ยกเลิกแล้ว ไม่มีอะไรถูกส่ง")
    expect(approval).to_be_hidden()
    assert outbox.queued() == 0


def test_the_scene_from_question_to_confirmed_move(page, outbox):
    ask(page)
    expect(chat(page)).to_contain_text(ANSWERED["hub_th"], timeout=20_000)
    ask(page, MOVES)  # the same session goes on
    approval = page.locator("#ask-approval")
    expect(approval).to_be_visible(timeout=20_000)
    expect(chat(page)).to_contain_text("ย้ายคนจากคัดมือ 1 คนไปช่วยป้อนสายพาน")
    expect(chat(page).locator("#moves-diagram")).to_be_visible()
    assert outbox.queued() == 0

    approval.get_by_role("button", name="ยืนยัน", exact=True).click()
    # the floor is read again; the clock may ask for a minute of its own first, so what counts is what is shown
    before = SCENE["floor"]["heads"]
    floor = page.get_by_role("group", name="สายคัดแยก")
    for name, now in (("คัดมือ", before["manual_sort"] - 1), ("ป้อนสายพาน", before["induct"] + 1)):
        expect(floor.get_by_role("button", name=f"{name} มีคน {now} ")).to_be_visible(timeout=20_000)
    done = page.locator("#order-done")
    expect(done).to_contain_text("ยืนยันแล้ว")
    # nothing has sent it, so the page says so and hands over the words
    expect(done).to_contain_text("ยังไม่ได้ส่งถึงทีม")
    page.context.grant_permissions(["clipboard-read", "clipboard-write"])
    done.get_by_role("button", name="คัดลอกไปแจ้งทีม").click()
    expect(done).to_contain_text("คัดลอกแล้ว")
    assert "ขอให้ย้ายคนจากคัดมือ 1 คนไปช่วยป้อนสายพาน" in page.evaluate("navigator.clipboard.readText()")
    expect(approval).to_be_hidden()
    assert outbox.queued() == 1
    [(moves,)] = outbox.moves()
    assert [(m["from_role"], m["to_role"], m["people"]) for m in moves] == [("manual_sort", "induct", 1)]

    # asked again: the confirmed move now counts, and there is nothing left to confirm
    ask(page, MOVES)
    expect(chat(page)).to_contain_text("นับการย้ายที่ยืนยันแล้ว: คัดมือ → ป้อนสายพาน 1 คน", timeout=20_000)
    expect(approval).to_be_hidden()
    assert outbox.queued() == 1


def test_the_desk_shows_the_shift_before_anyone_asks(page):
    # the overview query takes about 2 s and more when the machine is busy
    trips = page.locator("#trips")
    expect(trips).to_be_visible(timeout=20_000)
    expect(page.locator("#cards")).to_contain_text("รอคัด")
    expect(page.locator("#flow-chart")).to_be_visible()
    floor = page.get_by_role("group", name="สายคัดแยก")
    expect(floor).to_contain_text("เครื่องคัดแยก")
    expect(floor.get_by_role("button")).to_have_count(5, timeout=20_000)  # with or without the 3D model
    expect(page.locator("#shift")).to_have_text("กะ 15:00–23:00")
    expect(trips).to_contain_text("ประเมินจากคิว")  # every leaving truck is weighed against what waits
    expect(page.locator("#ask-approval")).to_be_hidden()

    leaving = trips.get_by_role("button", name="รถออก", exact=True)
    arriving = trips.get_by_role("button", name="รถเข้า", exact=True)
    expect(leaving).to_have_attribute("aria-pressed", "true")
    arriving.click()
    expect(arriving).to_have_attribute("aria-pressed", "true")
    expect(trips.get_by_role("heading", name="รถที่กำลังจะเข้า")).to_be_attached()
    expect(trips).not_to_contain_text("ประเมินจากคิว")


def test_a_full_truck_is_shown_and_asks_for_a_truck_not_for_people(page, outbox):
    def one_full_truck(route):
        body = route.fetch().json()
        full = {"on_time": "full", "sorted_by": None, "waiting_sort": 0, "capacity": 1500, "left_behind": 320}
        body["board"]["outages"] = []
        route.fulfill(json={**body, "trips": [{**body["trips"][0], "hub_th": "ลำปาง", **full}]})

    page.route("**/api/overview?*", one_full_truck)
    page.get_by_role("button", name="เดินหน้า 15 นาที").click()  # reads the overview again
    alert = page.locator("#agent-alert")
    expect(alert).to_contain_text("ลำปาง", timeout=20_000)
    expect(alert).to_contain_text("จุ 1,500 ขึ้นไม่ได้ 320")
    expect(alert).to_contain_text("ต้องขอรถเสริม")
    expect(page.locator("#trips")).to_contain_text("เต็ม")
    expect(alert.get_by_role("button", name="ขอรถเสริม")).to_be_visible()


def test_the_assistant_warns_first_and_offers_the_moves(page, outbox):
    def one_truck_at_risk(route):
        body = route.fetch().json()
        late = {"on_time": "late", "sorted_by": "2026-12-13T23:59:00+07:00", "left_behind": 0}
        trip = {**body["trips"][0], "hub_th": "ลำปาง", "promised": 900, "waiting_sort": 400, "will_miss": 260, **late}
        body["board"]["outages"] = []
        route.fulfill(json={**body, "trips": [trip]})

    page.route("**/api/overview?*", one_truck_at_risk)
    page.get_by_role("button", name="เดินหน้า 15 นาที").click()  # reads the overview again
    alert = page.locator("#agent-alert")
    expect(alert).to_contain_text("ลำปาง", timeout=20_000)
    expect(alert).to_contain_text("260 จาก 900")
    alert.get_by_role("button", name="ดูแผนย้ายคน").click()
    expect(page.locator("#ask-approval")).to_be_visible(timeout=20_000)
    expect(alert).to_be_hidden()  # the conversation takes its place
    assert outbox.queued() == 0


def test_the_assistant_shows_what_to_ask_and_what_to_do_next(page, outbox):
    guide, after = page.locator("#guide"), page.locator("#next-steps")
    expect(guide.get_by_role("listitem")).to_have_count(4, timeout=20_000)
    expect(after).to_be_hidden()  # nothing has been answered yet

    guide.get_by_role("button", name=re.compile("^คิวตอนนี้")).click()
    expect(chat(page)).to_contain_text("ชิ้นอยู่ในศูนย์", timeout=20_000)
    expect(after).to_have_count(1)
    ask(page, "รถคันไหนเสี่ยงตกรอบ")
    expect(after).to_have_count(1)  # only under the newest answer
    after.get_by_role("button", name="กลับหน้าแรกผู้ช่วย").click()
    expect(guide).to_be_visible()
    assert outbox.queued() == 0


def test_an_order_that_line_has_sent_says_so(page, outbox):
    ask(page, MOVES)
    page.locator("#ask-approval").get_by_role("button", name="ยืนยัน", exact=True).click(timeout=20_000)
    done = page.locator("#order-done")
    expect(done).to_contain_text("ยังไม่ได้ส่งถึงทีม", timeout=20_000)

    def sent(route):
        route.fulfill(json=[{**row, "sent_at": row["approved_at"]} for row in route.fetch().json()])

    page.route("**/api/outbox", sent)
    page.get_by_role("button", name="ย้อนกลับ 15 นาที").click()  # reads the orders again
    expect(done).to_contain_text("ในกลุ่ม LINE แล้ว", timeout=70_000)
    expect(done.get_by_role("button")).to_have_count(0)


def test_the_time_control_changes_what_is_shown(page):
    expect(page.locator("#trips")).to_be_visible(timeout=20_000)
    trigger = page.get_by_role("button", name="เลือกวันและเวลา")
    page.get_by_role("button", name="ย้อนกลับ 15 นาที").click()
    expect(trigger).to_contain_text("20:25")
    page.get_by_role("slider").fill("0")  # the start of the shift
    expect(trigger).to_contain_text("15:00")
    for _ in range(4):
        page.get_by_role("button", name="เดินหน้า 15 นาที").click()
    expect(trigger).to_contain_text("16:00")

    # the chart runs from the start of the shift to the chosen time
    plot = page.locator("#flow-chart").get_by_role("img")
    expect(plot).to_have_attribute("aria-label", "พัสดุรอคัด 15:00 ถึง 16:00", timeout=20_000)


def test_the_summary_is_asked_for_in_words_and_sends_nothing(page, outbox):
    set_time(page, "2026-12-01T23:00")  # inside every load
    ask(page, "สรุปกะนี้ให้หน่อย")
    expect(chat(page)).to_contain_text("ค้างในศูนย์", timeout=20_000)
    expect(chat(page)).to_contain_text("15:00–23:00")
    expect(page.locator("#ask-approval")).to_be_hidden()
    assert outbox.queued() == 0


def test_the_page_speaks_english_and_has_a_dark_mode(page):
    page.get_by_role("button", name="EN").click()
    expect(page.locator("#trips").get_by_role("button", name="Leaving", exact=True)).to_be_visible()
    expect(page.locator("#ask-question")).to_have_attribute("aria-label", re.compile(r"\w"))
    page.get_by_role("button", name="Toggle light/dark").click()
    dark = page.evaluate("document.documentElement.classList.contains('dark')")
    page.get_by_role("button", name="Toggle light/dark").click()
    assert dark != page.evaluate("document.documentElement.classList.contains('dark')")


def test_a_narrow_screen_does_not_scroll_sideways(browser, site):
    narrow = browser.new_page(viewport={"width": 390, "height": 800})
    narrow.goto(site)
    narrow.wait_for_load_state("networkidle")
    # the sort line is a list there, not a drawing to scroll sideways
    stages = narrow.get_by_role("list", name="สายคัดแยก")
    expect(stages.get_by_role("listitem")).to_have_count(5, timeout=20_000)
    narrow.get_by_role("button", name="เปิดผู้ช่วย").click()  # the assistant is a sheet on narrow screens
    expect(narrow.get_by_role("dialog")).to_be_visible()
    ask(narrow)
    expect(chat(narrow)).to_contain_text(ANSWERED["hub_th"], timeout=20_000)
    assert narrow.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    narrow.close()


def test_the_menu_is_a_sheet_on_a_narrow_screen(browser, site):
    narrow = browser.new_page(viewport={"width": 390, "height": 800})
    narrow.goto(site)
    expect(narrow.locator("#agent-panel")).to_be_hidden()
    narrow.get_by_role("button", name="เปิดเมนู").click()
    expect(narrow.get_by_role("dialog").get_by_role("button", name="เริ่มคุยใหม่")).to_be_visible()
    narrow.close()


def width(page: Page, selector: str) -> float:
    page.wait_for_timeout(300)  # the panel's width is animated for 150 ms
    return page.locator(selector).bounding_box()["width"]


def test_the_agent_panel_folds_and_its_width_is_dragged_and_saved(page):
    html = page.locator("html")
    panel = page.locator("#agent-panel")
    expect(panel).to_be_visible()
    page.get_by_role("button", name="ปิดผู้ช่วย").first.click()
    expect(panel).to_be_hidden()
    expect(html).to_have_attribute("data-chat", "closed")
    page.reload()
    expect(panel).to_be_hidden()  # saved
    page.keyboard.press("Control+l")
    expect(panel).to_be_visible()
    before = width(page, "#agent-panel")
    handle = page.get_by_role("separator", name="ปรับความกว้างของผู้ช่วย").bounding_box()
    x, y = handle["x"] + handle["width"] / 2, handle["y"] + 200
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x - 120, y, steps=5)
    page.mouse.up()
    wider = width(page, "#agent-panel")
    assert wider == pytest.approx(before + 120, abs=4)
    page.reload()
    expect(panel).to_be_visible()
    assert width(page, "#agent-panel") == pytest.approx(wider, abs=1)  # saved
    assert int(page.evaluate("localStorage.getItem('sortdesk.chat-width')")) == pytest.approx(wider, abs=1)
    page.get_by_role("separator", name="ปรับความกว้างของผู้ช่วย").press("ArrowRight")  # keyboard: narrower
    assert width(page, "#agent-panel") < wider


def test_a_conversation_survives_folding_the_agent_panel(page, outbox):
    ask(page)
    expect(chat(page)).to_contain_text(ANSWERED["hub_th"], timeout=20_000)
    page.keyboard.press("Control+l")
    page.keyboard.press("Control+l")
    expect(chat(page)).to_contain_text(ANSWERED["hub_th"])


def test_the_chart_compares_the_queue_with_yesterday(page):
    chart = page.locator("#flow-chart")
    expect(chart.locator("path[data-series]")).to_have_count(2, timeout=20_000)  # this shift and yesterday
    plot = chart.get_by_role("img")
    plot.scroll_into_view_if_needed()
    box = plot.bounding_box()
    tip = chart.get_by_role("tooltip")
    page.mouse.move(box["x"] + box["width"] * 0.4, box["y"] + box["height"] / 2)
    expect(tip).to_contain_text("กะนี้")
    expect(tip).to_contain_text("เมื่อวาน")
    page.mouse.move(box["x"] + box["width"] * 0.95, box["y"] + box["height"] / 2)  # after 20:40
    expect(tip).to_contain_text("เมื่อวาน")
    expect(tip).not_to_contain_text("กะนี้")  # nothing of this shift is known yet
    page.mouse.move(0, 0)
    expect(tip).to_be_hidden()


def test_the_strip_moves_through_the_shift_with_the_keyboard(page):
    slider = page.get_by_role("slider")
    expect(slider).to_be_enabled(timeout=20_000)
    slider.focus()
    for _ in range(3):  # the focus and the steps are kept while the figures load
        page.keyboard.press("ArrowLeft")
    expect(page.get_by_role("button", name="เลือกวันและเวลา")).to_contain_text("20:25")
    expect(slider).to_be_focused()


def test_a_decision_that_could_not_be_saved_can_be_tried_again(page, outbox):
    ask(page, MOVES)
    approval = page.locator("#ask-approval")
    expect(approval).to_be_visible(timeout=20_000)
    page.route("**/api/approvals/*", lambda route: route.abort())
    approval.get_by_role("button", name="ยืนยัน", exact=True).click()
    expect(approval.get_by_role("alert")).to_be_visible()
    assert outbox.queued() == 0
    page.unroute("**/api/approvals/*")
    approval.get_by_role("button", name="ยกเลิก", exact=True).click()
    expect(chat(page)).to_contain_text("ยกเลิกแล้ว ไม่มีอะไรถูกส่ง")


def test_an_old_plan_is_not_shown_on_the_floor_nor_confirmed(page, outbox):
    ask(page, MOVES)
    approval = page.locator("#ask-approval")
    expect(approval).to_be_visible(timeout=20_000)
    page.get_by_role("button", name="ย้อนกลับ 15 นาที").click()
    expect(approval).to_contain_text("แผนนี้คิดไว้ตอน 20:40")
    expect(approval.get_by_role("button", name="ยืนยัน", exact=True)).to_be_hidden()
    expect(page.get_by_role("group", name="สายคัดแยก")).not_to_contain_text("→")


def test_a_station_and_a_truck_open_and_close_from_the_keyboard(page):
    station = page.get_by_role("group", name="สายคัดแยก").get_by_role("button", name=re.compile("ป้อนสายพาน"))
    expect(station).to_be_visible(timeout=20_000)
    station.press("Enter")
    expect(page.locator("#station")).to_contain_text("คนตอนนี้")
    page.keyboard.press("Escape")
    expect(page.locator("#station")).to_be_hidden()
    expect(station).to_be_focused()


def test_a_refused_plan_is_closed_and_a_new_one_is_offered(page, outbox):
    ask(page, MOVES)
    approval = page.locator("#ask-approval")
    expect(approval).to_be_visible(timeout=20_000)
    page.route("**/api/approvals/*", lambda route: route.fulfill(status=409, json={"detail": "stale"}))
    approval.get_by_role("button", name="ยืนยัน", exact=True).click()
    expect(chat(page)).to_contain_text("ยืนยันไม่ได้แล้ว")
    expect(approval).to_be_hidden()
    expect(page.get_by_role("group", name="สายคัดแยก")).not_to_contain_text("→")  # nobody is shown as moved
    assert outbox.queued() == 0


def test_an_order_is_given_from_the_truck_and_shown_as_ordered(page, outbox):
    truck = page.locator("#trips").get_by_role("button", name=re.compile(r"จะตกรอบ \d")).first
    expect(truck).to_be_visible(timeout=20_000)
    truck.click()
    page.locator("#truck-orders").get_by_role("button", name="ขอเลื่อนรถ").click(timeout=20_000)
    approval = page.locator("#ask-approval")
    expect(approval).to_contain_text("รอเพิ่ม 20 นาที", timeout=20_000)
    chat(page).get_by_role("button", name="30 นาที").click()
    expect(approval).to_contain_text("รอเพิ่ม 30 นาที", timeout=20_000)
    assert outbox.queued() == 0
    approval.get_by_role("button", name="ยืนยัน", exact=True).click()
    expect(chat(page)).to_contain_text("ยืนยันแล้ว")
    assert outbox.queued() == 1 and outbox.moves() == []
    # the board, its total and the assistant go on with what the order should bring
    ask(page, "รถไปไหนเสี่ยงสุด")
    expect(chat(page)).to_contain_text("ยังไม่รวมผลที่คาดจากคำสั่งที่ยืนยันแล้ว", timeout=20_000)

    page.reload()  # the page opens at how things stand now, with what has been ordered
    expect(page.locator("#ordered")).to_contain_text("รอเพิ่ม 30 นาที", timeout=20_000)
    expect(page.locator("#orders-effect")).to_contain_text(re.compile(r"[1-9]\d* ชิ้น"), timeout=20_000)
    expect(page.locator("#agent-alert")).to_be_visible()


def test_an_order_and_what_to_do_first_are_asked_for_in_words(page, outbox):
    truck = page.locator("#trips").get_by_role("button", name=re.compile(r"จะตกรอบ \d")).first
    expect(truck).to_be_visible(timeout=20_000)
    hub = truck.get_attribute("aria-label").split(",")[0]
    ask(page, f"เลื่อนรถไป{hub} 20 นาที")  # a later cut-off helps any truck; sorting it first may not
    expect(page.locator("#ask-approval")).to_contain_text(f"ขอให้รถ{hub} รอบ", timeout=20_000)
    ask(page, "ตอนนี้ต้องทำอะไรก่อน")
    expect(page.locator("#chat-briefing")).to_contain_text("จะตกรอบราว")
    assert outbox.queued() == 0


def test_the_real_time_is_followed_and_the_past_takes_no_orders(browser, site):
    page = browser.new_page()
    clock = {"now": "2026-12-13T20:40:00+07:00", "live": True, "first": "2026-12-06T20:40:00+07:00"}
    page.route("**/api/clock", lambda route: route.fulfill(json={**clock, "last": clock["now"]}))
    page.goto(site)
    trigger = page.get_by_role("button", name="เลือกวันและเวลา")
    expect(trigger).to_contain_text("20:40", timeout=20_000)
    expect(page.get_by_role("button", name="ให้เวลาเดิน")).to_be_hidden()  # it runs by itself
    expect(page.get_by_role("button", name="เดินหน้า 15 นาที")).to_be_disabled()
    page.get_by_role("button", name="ย้อนกลับ 15 นาที").click()
    expect(trigger).to_contain_text("20:25")
    ask(page, MOVES)
    approval = page.locator("#ask-approval")
    expect(approval).to_contain_text("กำลังย้อนดูเวลาที่ผ่านมา", timeout=20_000)
    expect(approval.get_by_role("button", name="ยืนยัน", exact=True)).to_be_hidden()
    page.get_by_role("button", name="กลับมาตอนนี้").first.click()
    expect(trigger).to_contain_text("20:4")
    page.close()


def test_the_clock_waits_for_a_plan_and_goes_on_after_it(page, outbox):
    slider = page.get_by_role("slider")
    page.get_by_role("button", name="ให้เวลาเดิน").click()
    ask(page, MOVES)
    approval = page.locator("#ask-approval")
    expect(approval).to_be_visible(timeout=20_000)
    page.wait_for_timeout(1000)  # figures of the last minute may still come in
    waits = slider.get_attribute("aria-valuetext")
    page.wait_for_timeout(3500)
    assert slider.get_attribute("aria-valuetext") == waits
    approval.get_by_role("button", name="ยกเลิก", exact=True).click()
    expect(slider).not_to_have_attribute("aria-valuetext", waits, timeout=20_000)
    page.get_by_role("button", name="หยุดเวลา").click()


def test_a_truck_on_the_floor_says_which_one_it_is(page):
    canvas = page.locator("canvas")
    try:
        expect(canvas).to_be_visible(timeout=20_000)
    except AssertionError:
        pytest.skip("no 3D model in this browser")
    page.wait_for_timeout(1000)
    box, tip = canvas.bounding_box(), page.locator("#floor-tip")

    def point(words: str, xs: range):
        for x in xs:
            for y in range(20, 80, 5):
                at = box["x"] + box["width"] * x / 100, box["y"] + box["height"] * y / 100
                page.mouse.move(*at)
                page.wait_for_timeout(30)
                if tip.count() and words in (text := tip.inner_text()):
                    return text.split("\n")[0], at
        raise AssertionError(f"no truck with {words}")

    _, arriving = point("รถเข้าจาก", range(3, 32))
    leaving, _ = point("ออก 20:4", range(97, 60, -1))
    row = page.locator("#trips").get_by_role("button", name=re.compile(f"^{leaving},"))
    expect(row).to_have_attribute("data-lit", "true")
    page.mouse.down()
    page.mouse.up()
    expect(page.get_by_role("dialog", name=leaving)).to_contain_text("คัดแล้ว")
    # the next press opens the next truck, without closing the first one by hand, and turns the board
    page.mouse.click(*arriving)
    expect(page.get_by_role("dialog", name=re.compile("^จาก "))).to_be_visible()
    expect(page.get_by_role("button", name="รถเข้า", exact=True)).to_have_attribute("aria-pressed", "true")
    page.keyboard.press("Escape")
    # and a row lights its truck
    page.get_by_role("button", name="รถออก", exact=True).click()
    row.hover()
    expect(tip).to_contain_text(leaving)


def test_a_running_shift_speaks_only_for_the_trucks_that_left(page):
    page.get_by_role("link", name="ส่งกะ").click()
    report = page.locator("section[aria-labelledby=handover-head]")
    state = page.locator("#handover-state")
    expect(state).to_contain_text("กะนี้กำลังทำงาน นับถึง 20:40", timeout=20_000)
    expect(report).to_contain_text(re.compile(r"อีก \d+ คันใน 3 ชม\. ข้างหน้าจะตกรอบราว [\d,]+ ชิ้น"))
    # the same total as the assistant beside it
    trucks, parcels = re.search(r"อีก (\d+) คันใน.*?ราว ([\d,]+) ชิ้น", report.inner_text()).groups()
    expect(page.locator("#agent-alert h2")).to_have_text(f"จะตกรอบราว {parcels} ชิ้น ใน {trucks} คัน")
    expect(report).not_to_contain_text("ของไปกับรถครบทุกคัน")
    # nothing lies ahead of a shift that is over
    page.get_by_role("button", name="กะก่อนหน้า").click()
    expect(page.locator("#handover-shift")).to_contain_text("กะเช้า")
    expect(state).to_contain_text("กะที่เพิ่งจบ", timeout=20_000)
    expect(page.locator("#handover-next")).to_have_text("ของและรถที่ค้างให้กะถัดไป", timeout=20_000)
    expect(report).not_to_contain_text("ข้างหน้าจะตกรอบ")


def test_the_shift_is_handed_over_and_the_one_before_is_a_step_back(page):
    page.get_by_role("link", name="ส่งกะ").click()
    shift, figures = page.locator("#handover-shift"), page.locator("#handover-figures")
    expect(shift).to_contain_text("กะบ่าย 15:00–23:00", timeout=20_000)
    # what was here, plus what came, less what went, is what is left
    expect(figures).to_contain_text("ค้างมาก่อนกะ", timeout=20_000)
    was, came, went, left = (int(re.sub(r"\D", "", n)) for n in figures.locator(".fig").all_inner_texts())
    assert was + came - went == left
    page.get_by_label("บันทึกถึงกะถัดไป").fill("ช่อง 4 มีเสียงดัง")
    page.get_by_role("button", name="กะก่อนหน้า").click()
    expect(shift).to_contain_text("กะเช้า 07:00–15:00")
    expect(figures).to_be_visible(timeout=20_000)
    expect(page.get_by_label("บันทึกถึงกะถัดไป")).to_have_value("")  # a note belongs to its shift
    with page.expect_download() as table:
        page.get_by_role("button", name="ดาวน์โหลดตาราง").click()
    assert table.value.suggested_filename == "sortdesk-2026-12-13-0700.csv"
    page.get_by_role("button", name="กะถัดไป", exact=True).click()
    expect(page.get_by_label("บันทึกถึงกะถัดไป")).to_have_value("ช่อง 4 มีเสียงดัง", timeout=20_000)


def test_the_totals_move_between_two_reads(browser, site):
    """With the real time the page reads the shift once a minute and plays that minute's events meanwhile."""
    page = browser.new_page()

    def live(route):
        answer = route.fetch()
        body = answer.json()
        body["live"] = True
        route.fulfill(response=answer, json=body)

    def evening(route):
        route.continue_(url=re.sub(r"as_of=[^&]+", "as_of=2026-12-13T19:00", route.request.url))

    page.route("**/api/clock*", live)
    page.route("**/api/overview*", evening)
    page.goto(site)
    cards = page.locator("#cards .fig")
    expect(cards.nth(2)).to_be_visible(timeout=20_000)
    waiting, done = (int(cards.nth(i).inner_text().replace(",", "")) for i in (1, 2))
    page.wait_for_timeout(8_000)
    assert int(cards.nth(2).inner_text().replace(",", "")) > done
    # what waits is not played: it is the figure the assistant and the floor say too
    assert int(cards.nth(1).inner_text().replace(",", "")) == waiting
    expect(page.locator("#guide")).to_contain_text(f"รอคัด {waiting:,} ชิ้น")
    page.close()


def enter(browser, site, people, who):
    page = browser.new_context().new_page()
    page.goto(site)
    page.get_by_label("ชื่อผู้ใช้").fill(f"{people}.{who}")
    page.get_by_label("รหัสผ่าน").fill(PASSWORD)
    expect(page.locator("#trips")).to_have_count(0)  # nothing of the floor before signing in
    page.get_by_role("button", name="เข้าสู่ระบบ").click()
    expect(page.locator("#agent-alert h2")).to_be_visible(timeout=20_000)
    return page


def hold_a_truck(page):
    truck = page.locator("#trips").get_by_role("button", name=re.compile(r"จะตกรอบ \d")).first
    truck.click(timeout=20_000)
    page.locator("#truck-orders").get_by_role("button", name="ขอเลื่อนรถ").click(timeout=20_000)
    page.locator("#ask-approval").get_by_role("button", name="ยืนยัน", exact=True).click(timeout=20_000)
    expect(chat(page)).to_contain_text("โดย สมชาย", timeout=20_000)


def test_the_plan_is_made_again_when_someone_else_gives_an_order(browser, site, people, outbox, monkeypatch):
    monkeypatch.setenv("SORTDESK_ACCESS", "members")
    boss, lead = enter(browser, site, people, "boss"), enter(browser, site, people, "lead")
    slider = boss.get_by_role("slider")
    clock = datetime.strptime(slider.get_attribute("aria-valuetext")[:5], "%H:%M")
    # the day, not the hour: the button shows both, and the clock may still be loading
    day = re.search(r"(\d+) ธ\.ค\.", boss.get_by_role("button", name="เลือกวันและเวลา").inner_text())
    boss.wait_for_load_state("networkidle")
    plans = []
    boss.on("request", lambda r: "/api/plan" in r.url and plans.append(r.url))

    def a_minute_later(minutes):
        set_time(boss, f"2026-12-{int(day[1]):02d}T{clock + timedelta(minutes=minutes):%H:%M}")
        boss.wait_for_load_state("networkidle")

    a_minute_later(1)
    assert plans == []  # a minute alone does not change the plan
    hold_a_truck(lead)
    with boss.expect_request("**/api/plan*", timeout=20_000):
        a_minute_later(2)
    expect(boss.locator("#ordered")).to_contain_text("โดย สมชาย", timeout=20_000)
    lead.context.close()
    boss.context.close()


def test_two_people_at_one_hub_sign_in_and_see_the_same_order(browser, site, people, outbox, monkeypatch):
    monkeypatch.setenv("SORTDESK_ACCESS", "members")
    lead = enter(browser, site, people, "lead")
    hold_a_truck(lead)

    boss = enter(browser, site, people, "boss")
    expect(boss.locator("#ordered")).to_contain_text("โดย สมชาย", timeout=20_000)
    expect(boss.locator("#orders-effect")).to_contain_text(re.compile(r"[1-9]\d* ชิ้น"), timeout=20_000)
    boss.get_by_role("button", name="บัญชีของ สมหญิง").click()
    boss.get_by_role("link", name="ตั้งค่า").click()
    expect(boss.locator("#people")).to_contain_text("สมชาย", timeout=20_000)
    boss.get_by_role("button", name="บัญชีของ สมหญิง").click()
    boss.get_by_role("button", name="ออกจากระบบ").click()
    expect(boss.get_by_label("ชื่อผู้ใช้")).to_be_visible(timeout=20_000)
    lead.context.close()
    boss.context.close()


def changed_overview(page: Page, change):
    """The page reads the real overview with `change` made to it."""

    def handle(route):
        answer = route.fetch()
        body = answer.json()
        change(body)
        route.fulfill(response=answer, json=body)

    page.route("**/api/overview*", handle)


def test_the_strip_at_the_top_is_stepped_by_hand_and_opens_what_it_is_about(page):
    def nearly_full(d):
        now = datetime.fromisoformat(d["as_of"])  # the two may be written in different time zones
        truck = next(t for t in d["trips"] if datetime.fromisoformat(t["cutoff"]) > now)
        truck.update(on_time="ok", capacity=1000, promised=960)

    changed_overview(page, nearly_full)
    set_time(page, "2026-12-13T20:41")
    strip = page.locator("#insights")
    line = strip.locator("[data-kind='room']")
    for _ in range(6):
        if line.count():
            break
        strip.get_by_role("button", name="ข้อถัดไป").click()
        page.wait_for_timeout(300)
    expect(line).to_contain_text("เหลือที่ว่างอีก 40 ชิ้น")
    line.get_by_role("button").click()
    expect(page.get_by_role("dialog")).to_contain_text("1,000")  # its card, with what it holds


def test_the_strip_stands_beside_the_clock_or_under_it(page):
    strip, clock = page.locator("#insights"), page.locator("header")
    strip.wait_for()

    def beside():
        a, b = strip.bounding_box(), clock.get_by_role("link").first.bounding_box()
        return a["y"] < b["y"] + b["height"] and b["y"] < a["y"] + a["height"]

    page.set_viewport_size({"width": 1440, "height": 900})
    assert beside()
    page.set_viewport_size({"width": 390, "height": 844})
    assert not beside()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def test_a_stopped_sorter_stays_at_the_top(page):
    def stop(d):
        at = d["board"]["flow"][-3]["at"]
        d["board"]["outages"] = [{"start": at, "end": d["as_of"], "ongoing": True, "state": "down"}]

    changed_overview(page, stop)
    set_time(page, "2026-12-13T20:41")
    expect(page.locator("#insights [data-kind='stopped']")).to_contain_text("ทุก 10 นาทีที่เครื่องหยุด")
    page.wait_for_timeout(10_000)  # longer than a turn
    expect(page.locator("#insights [data-kind='stopped']")).to_be_visible()
