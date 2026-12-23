"""HTTP API and the one page that uses it. Run with `make app`."""

import hmac
import json
import logging
import os
import threading
import time
import uuid
from collections import deque
from collections.abc import Awaitable, Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from typing import Annotated, Any, Literal

import psycopg
from fastapi import BackgroundTasks, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command
from pydantic import AfterValidator, BaseModel, BeforeValidator, Field, StrictBool

from . import causes, db, desk, limits, line, line_webhook, orders, outbox, summary, tools
from .agent import BANGKOK, Floor, Said, State, build_graph, lang_of
from .assistant import Model, ModelError, Number, gemini
from .planner import Move, Outlook, Step, after_moves, plan

app = FastAPI(title="sortdesk")
# the overview is a few hundred KB of JSON; compressed it is a small part of that
app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=5)
log = logging.getLogger(__name__)
request_limit = limits.RequestLimit.from_env()


@app.middleware("http")
async def limit_requests(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
    """The page's own files and the platform's health check are free; LINE calls from few addresses."""
    path = request.url.path
    if path.startswith("/api/") and not path.startswith(("/api/health", "/api/line/")):
        if not request_limit.allows(limits.visitor_of(request)):
            detail = "เรียกถี่เกินไป รอสักครู่แล้วลองใหม่"
            return JSONResponse({"detail": detail}, status_code=429, headers={"Retry-After": "60"})
    return await call_next(request)


def _lookup(as_of: datetime, hours: int, limit: int) -> list[tools.TripRisk]:
    with db.connect() as conn:
        trips = tools.trips_by_risk(conn, as_of, hours=hours, limit=limit)
        # a full truck whose parcels are all sorted has nothing else to explain
        behind = [t for t in trips if t.get("on_time") in ("late", "stopped", "tight") or _late_and_full(t)]
        moves = [m for confirmed in tools.confirmed_moves(conn, as_of) for m in confirmed]
        found = causes.causes_for(conn, as_of, [t["trip_id"] for t in behind], after_moves({}, moves))
    for trip in behind:
        trip["causes"] = found[trip["trip_id"]]
    for trip in trips:
        if trip.get("on_time") == "full":
            full = causes.truck_full(trip["capacity"], trip["left_behind"])
            trip["causes"] = [full, *trip.get("causes", [])]
    return trips


def _late_and_full(trip: tools.TripRisk) -> bool:
    by = trip.get("sorted_by")
    return trip.get("on_time") == "full" and trip["waiting_sort"] > 0 and (by is None or by > trip["cutoff"])


def _heads(conn: psycopg.Connection[Any], as_of: datetime) -> tuple[dict[str, int], list[list[Move]]]:
    """People per role with the confirmed moves applied, and those moves, one list per confirmation."""
    counted = tools.confirmed_moves(conn, as_of)
    return after_moves(tools.heads(conn, as_of), [m for moves in counted for m in moves]), counted


def _staffing(as_of: datetime) -> Floor:
    with db.connect() as conn:
        queues = tools.queues(conn, as_of)
        heads, counted = _heads(conn, as_of)
    confirmed = [m for moves in counted for m in moves]
    return {"queues": queues, "heads": heads, "confirmed": confirmed, "seen": len(counted)}


def _outlook(as_of: datetime) -> Outlook:
    with db.connect() as conn:
        return tools.outlook(conn, as_of)


def _queue(thread_id: str, message: str, effect: outbox.Effect | None) -> int:
    return outbox.add(thread_id, message, effect)


def configured_model() -> tuple[str, Model] | None:
    """The model named in .env, or None to answer from fixed queries only."""
    key, name = os.environ.get("GEMINI_API_KEY"), os.environ.get("SORTDESK_MODEL")
    return (name, gemini(key, name)) if key and name else None


# TODO: paused approvals live in memory, so a restart forgets them. Use a Postgres
# checkpointer when that matters.
_checkpoints = InMemorySaver()
model = configured_model()
graph = build_graph(_lookup, _staffing, _queue, _checkpoints, model, _outlook)
# answers from fixed queries when the model cannot be reached, e.g. the free quota is used up
plain_graph = build_graph(_lookup, _staffing, _queue, _checkpoints, outlook=_outlook)
NO_MODEL_NOTE = {
    "th": "(โมเดลตอบไม่ได้ตอนนี้ จึงตอบจากคำสั่งค้นข้อมูลแบบตายตัว)",
    "en": "(The model can't answer right now, so this answer comes from a fixed query.)",
}
# only set on the public demo (see docs/deploy.md); unset, nothing is limited
model_limits = limits.ModelLimits.from_env()
LIMIT_NOTES = {
    "th": {
        "hour": "(เดโมนี้ให้ถามโมเดลได้ {n} ครั้งต่อชั่วโมง คำถามนี้จึงตอบจากคำสั่งค้นข้อมูลแบบตายตัว ถามโมเดลได้อีกในราว {m} นาที)",
        "day": "(วันนี้คำถามถึงโมเดลครบจำนวนที่เดโมตั้งไว้แล้ว คำถามนี้จึงตอบจากคำสั่งค้นข้อมูลแบบตายตัว)",
    },
    "en": {
        "hour": "(This demo lets each visitor ask the model {n} times an hour, "
        "so this answer comes from a fixed query. You can ask the model again in about {m} minutes.)",
        "day": "(The demo has used today's questions to the model, so this answer comes from a fixed query.)",
    },
}
_approval_lock = threading.Lock()
MAX_WAITING = 300
_waiting: deque[str] = deque()  # threads paused for the lead, oldest first


def _keep(thread_id: str, waits: bool) -> None:
    """Keep an answer's state only while it waits for the lead. The checkpointer never forgets on its own,
    at some 30 KB an answer, and suggestions nobody decides on would pile up, so the oldest make room."""
    if not waits:
        _checkpoints.delete_thread(thread_id)
        return
    with _approval_lock:
        _waiting.append(thread_id)
        while len(_waiting) > MAX_WAITING:
            _checkpoints.delete_thread(_waiting.popleft())


def _forget(thread_id: str) -> None:
    """Drop a decided answer; the caller holds _approval_lock."""
    _checkpoints.delete_thread(thread_id)
    if thread_id in _waiting:
        _waiting.remove(thread_id)


def _in_range(ts: datetime) -> datetime:
    # nearer the ends of the calendar the time zone and the look-back windows overflow
    if not 2000 <= ts.year <= 2100:
        raise ValueError("the year must be between 2000 and 2100")
    return ts


def _valid_text(value: Any) -> Any:
    """Half a surrogate pair (a cut emoji) is legal in JSON but cannot be stored or sent on."""
    return value.encode("utf-16", "surrogatepass").decode("utf-16", "replace") if isinstance(value, str) else value


AsOf = Annotated[datetime, AfterValidator(_in_range)]


Text = Annotated[str, BeforeValidator(_valid_text)]


class Turn(BaseModel):
    question: Text = Field(max_length=500)
    answer: Text = Field(max_length=1500)


class AskRequest(BaseModel):
    question: Text = Field(min_length=1, max_length=500)
    as_of: AsOf = Field(description="Bangkok time if no offset is given")
    hours: int = Field(default=3, ge=1, le=12)
    history: list[Turn] = Field(default=[], max_length=4, description="what was said before, oldest first")


class AskResponse(BaseModel):
    question: str
    as_of: str
    text: str
    trips: list[tools.TripRisk]
    source: str
    model: str | None
    kind: str
    numbers: list[Number]
    causes: list[str]
    simulated: bool
    thread_id: str
    draft: str | None  # waiting for approval when not null


Lang = Literal["th", "en"]


class MovesRequest(BaseModel):
    as_of: AsOf = Field(description="Bangkok time if no offset is given")
    lang: Lang = "th"


class MovesResponse(BaseModel):
    as_of: str
    text: str
    moves: list[Move]
    queues: dict[str, int]
    heads: dict[str, int]
    steps: list[Step]
    missed_before: int
    missed_after: int
    until: str | None
    source: str
    model: str | None
    simulated: bool
    thread_id: str
    draft: str | None


class OrderRequest(BaseModel):
    kind: orders.OrderKind
    trip_id: int
    as_of: AsOf = Field(description="Bangkok time if no offset is given")
    minutes: int = Field(default=20, ge=5, le=60, description="how long to hold the truck")
    lang: Lang = "th"


class OrderResponse(BaseModel):
    order: orders.Order
    simulated: bool
    thread_id: str
    draft: str


class Seen(BaseModel):
    """What the lead had on screen, so that a restarted server can work the same thing out again."""

    draft: Text = Field(max_length=2000)
    as_of: AsOf
    lang: Lang = "th"
    order: OrderRequest | None = None  # none: a staffing plan


class Decision(BaseModel):
    approve: StrictBool
    seen: Seen | None = None


class DecisionResponse(BaseModel):
    status: str  # approved, rejected
    outbox_id: int | None = None


def _prune_outbox_every(seconds: float) -> None:
    while True:
        try:
            outbox.prune()
        except psycopg.Error as exc:
            log.warning("could not prune the outbox: %s", exc)
        time.sleep(seconds)


if outbox.keep_minutes() is not None:
    threading.Thread(target=_prune_outbox_every, args=(300,), daemon=True, name="outbox-prune").start()


def _local(ts: datetime) -> datetime:
    return ts.replace(tzinfo=BANGKOK) if ts.tzinfo is None else ts


def _config(thread_id: str) -> RunnableConfig:
    return {"configurable": {"thread_id": thread_id}}


@app.get("/api/health")
def health() -> dict[str, Any]:
    try:
        with db.connect() as conn:
            first, last = tools.data_range(conn)
    except Exception as exc:  # the page shows this instead of a blank screen
        raise HTTPException(status_code=503, detail=f"database not ready: {type(exc).__name__}") from exc
    return {"first_cutoff": first, "last_cutoff": last, "simulated": True}


def _limit_note(visitor: str, lang: str) -> str | None:
    """The note to show when this question may not go to the model, else None."""
    if model is None:
        return None  # no model to protect; the fixed query answers anyway
    hit = model_limits.take(visitor)
    if hit is None:
        return None
    return LIMIT_NOTES[lang][hit].format(n=model_limits.per_hour, m=model_limits.wait_minutes(visitor))


def _run_ask(
    question_text: str, as_of: datetime, hours: int, visitor: str, history: list[Said] | None = None
) -> tuple[dict[str, Any], str]:
    """Answer one question, from the model when the limits allow, else from the fixed query."""
    thread_id = uuid.uuid4().hex
    question: State = {"question": question_text, "as_of": _local(as_of).isoformat(), "hours": hours}
    if history:
        question["history"] = history
    lang = lang_of(question_text)
    note = _limit_note(visitor, lang)
    try:
        if note:
            state = plain_graph.invoke(question, _config(thread_id))
            state["answer"]["text"] = f"{state['answer']['text']}\n{note}"
        else:
            try:
                state = graph.invoke(question, _config(thread_id))
            except ModelError as exc:
                log.warning("model unavailable: %s", exc)
                _keep(thread_id, waits=False)
                thread_id = uuid.uuid4().hex
                state = plain_graph.invoke(question, _config(thread_id))
                state["answer"]["text"] = f"{state['answer']['text']}\n{NO_MODEL_NOTE[lang]}"
    except psycopg.Error as exc:  # e.g. data is being reloaded, or the 5 s limit
        _keep(thread_id, waits=False)
        raise HTTPException(status_code=503, detail=f"อ่านข้อมูลไม่สำเร็จ: {type(exc).__name__}") from exc
    _keep(thread_id, waits=bool(state.get("draft")))
    return state, thread_id


@app.post("/api/ask")
def ask(req: AskRequest, request: Request) -> AskResponse:
    said: list[Said] = [{"question": t.question, "answer": t.answer} for t in req.history]
    state, thread_id = _run_ask(req.question, req.as_of, req.hours, limits.visitor_of(request), said)
    return AskResponse(**state["answer"], simulated=True, thread_id=thread_id, draft=state.get("draft"))


def _suggest(thread_id: str, as_of: datetime, lang: str, order: OrderRequest | None = None) -> dict[str, Any]:
    """Work out a staffing plan, or an order for one truck, up to where it waits for the lead."""
    at = _local(as_of)
    start: State = {"kind": "order" if order else "moves", "as_of": at.isoformat(), "lang": lang}
    if order:
        with db.connect() as conn:
            start["order"] = orders.facts(conn, at, order.trip_id, order.kind, order.minutes, lang)
    return dict(graph.invoke(start, _config(thread_id)))


@app.post("/api/orders")
def order_for_truck(req: OrderRequest) -> OrderResponse:
    """What sorting one truck first, holding it or an extra truck should bring, with the message to confirm."""
    thread_id = uuid.uuid4().hex
    try:
        state = _suggest(thread_id, req.as_of, req.lang, req)
    except orders.NoTruck as exc:
        raise HTTPException(status_code=404, detail="รถคันนี้ตัดรอบไปแล้ว") from exc
    except psycopg.Error as exc:
        _keep(thread_id, waits=False)
        raise HTTPException(status_code=503, detail=f"อ่านข้อมูลไม่สำเร็จ: {type(exc).__name__}") from exc
    _keep(thread_id, waits=True)
    return OrderResponse(order=state["answer"], simulated=True, thread_id=thread_id, draft=state["draft"])


@app.post("/api/moves")
def moves(req: MovesRequest) -> MovesResponse:
    thread_id = uuid.uuid4().hex
    try:
        state = _suggest(thread_id, req.as_of, req.lang)
    except psycopg.Error as exc:
        _keep(thread_id, waits=False)
        raise HTTPException(status_code=503, detail=f"อ่านข้อมูลไม่สำเร็จ: {type(exc).__name__}") from exc
    _keep(thread_id, waits=bool(state.get("draft")))
    return MovesResponse(**state["answer"], simulated=True, thread_id=thread_id, draft=state.get("draft"))


def _waits(thread_id: str) -> bool:
    return graph.get_state(_config(thread_id)).next == ("approval",)


def _again(thread_id: str, seen: Seen) -> bool:
    """Bring back a suggestion the server forgot (it restarted, or it is a very old one). It only waits for
    the lead again when it comes out word for word as the lead saw it."""
    try:
        state = _suggest(thread_id, seen.as_of, seen.lang, seen.order)
    except (psycopg.Error, orders.NoTruck):
        return False
    if state.get("draft") == seen.draft and _waits(thread_id):
        return True
    _forget(thread_id)
    return False


@app.post("/api/approvals/{thread_id}")
def decide(thread_id: str, decision: Decision) -> DecisionResponse:
    """The lead's confirm or cancel for one paused answer. Each pause is decided once."""
    with _approval_lock:
        if not _waits(thread_id) and not (decision.approve and decision.seen and _again(thread_id, decision.seen)):
            raise HTTPException(status_code=404, detail="ไม่มีรายการที่รอยืนยัน")
        try:
            state = graph.invoke(Command(resume=decision.approve), _config(thread_id))
        except outbox.Stale as exc:
            detail = "กะนี้มีการยืนยันย้ายคนที่คำแนะนำนี้ไม่ได้นับ กดเสนอใหม่ด้วยเวลาหลังการยืนยันล่าสุด"
            raise HTTPException(status_code=409, detail=detail) from exc
        except Exception as exc:
            raise HTTPException(status_code=503, detail="บันทึกไม่สำเร็จ ลองถามใหม่อีกครั้ง") from exc
        finally:
            _forget(thread_id)
    if not decision.approve:
        return DecisionResponse(status="rejected")
    return DecisionResponse(status="approved", outbox_id=state["outbox_id"])


@app.get("/api/summary")
def shift_summary(as_of: AsOf, lang: Lang = "th") -> dict[str, Any]:
    """The end-of-shift summary at `as_of`. Reading only, nothing is sent."""
    try:
        with db.connect() as conn:
            return dict(summary.end_of_shift(conn, _local(as_of), lang))
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail=f"อ่านข้อมูลไม่สำเร็จ: {type(exc).__name__}") from exc


class Overview(BaseModel):
    """Everything the control-room page shows before anyone asks a question."""

    as_of: str
    summary: dict[str, Any]
    trips: list[tools.TripRisk]
    loading: list[desk.LoadingTruck]
    inbound: list[tools.InboundTruck]
    at_doors: desk.AtDoors
    heads: dict[str, int]
    board: tools.Board
    simulated: bool


def _in_own_connection(fn: Any, *args: Any, **kwargs: Any) -> Any:
    with db.connect() as conn:
        return fn(conn, *args, **kwargs)


@app.get("/api/overview")
def overview(as_of: AsOf) -> Overview:
    at = _local(as_of)
    start, end = summary.shift_period(at)
    # each query reads the parcel table on its own; separate connections let them run side by side
    jobs = {
        "summary": (summary.end_of_shift, at),
        "trips": (tools.trips_by_risk, at, 3, 1000),
        "loading": (desk.loading_trucks, at),
        "inbound": (tools.inbound_trucks, at, 2, 60),
        "at_doors": (desk.at_doors, at),
        "heads": (_heads, at),
        "board": (tools.shift_board, at, start, end),
    }
    try:
        with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
            done = {name: pool.submit(_in_own_connection, *job) for name, job in jobs.items()}
            got = {name: future.result() for name, future in done.items()}
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail=f"อ่านข้อมูลไม่สำเร็จ: {type(exc).__name__}") from exc
    return Overview(
        as_of=at.isoformat(),
        summary=dict(got["summary"]),
        trips=got["trips"],
        loading=got["loading"],
        inbound=got["inbound"],
        at_doors=got["at_doors"],
        heads=got["heads"][0],
        board=got["board"],
        simulated=True,
    )


class PlanPreview(BaseModel):
    """What moving people would do, to show before anyone asks. Nothing waits for the lead because of it."""

    as_of: str
    moves: list[Move]
    missed_before: int
    missed_after: int
    until: str


@app.get("/api/plan")
def plan_preview(as_of: AsOf) -> PlanPreview:
    """The same plan /api/moves would suggest at `as_of`, without a draft to confirm."""
    at = _local(as_of)
    try:
        floor, outlook = _staffing(at), _outlook(at)
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail=f"อ่านข้อมูลไม่สำเร็จ: {type(exc).__name__}") from exc
    best = plan(floor["queues"], floor["heads"], at, outlook)
    return PlanPreview(
        as_of=at.isoformat(),
        moves=best["moves"],
        missed_before=best["missed_before"],
        missed_after=best["missed_after"],
        until=best["until"].isoformat(),
    )


class TruckCauses(BaseModel):
    trip_id: int
    causes: list[str]


@app.get("/api/trucks/{trip_id}/causes")
def truck_causes(trip_id: int, as_of: AsOf, lang: Lang = "th") -> TruckCauses:
    """Why this truck's parcels are still waiting, in words. The rules are the assistant's; no model is asked."""
    trip = next((t for t in _lookup(_local(as_of), 3, 1000) if t["trip_id"] == trip_id), None)
    if trip is None:
        raise HTTPException(status_code=404, detail="ไม่มีรถคันนี้ในอีก 3 ชั่วโมงข้างหน้า")
    return TruckCauses(trip_id=trip_id, causes=[causes.words(c, lang) for c in trip.get("causes", [])])


# LINE. Two ways in. With n8n (integrations/n8n), n8n checks LINE's signature and does all the
# sending, and the endpoints below only answer n8n, which sends the shared SORTDESK_BOT_TOKEN.
# Without it, LINE calls /api/line/webhook directly. Each exists only when its keys are set.
BOT_TOKEN = os.environ.get("SORTDESK_BOT_TOKEN", "").strip()
# the page the cards' button opens
BOARD_URL = os.environ.get("SORTDESK_PUBLIC_URL", "").strip() or None


LINE_SECRET = os.environ.get("LINE_CHANNEL_SECRET", "").strip()
LINE_TOKEN = os.environ.get("LINE_CHANNEL_ACCESS_TOKEN", "").strip()
WEBHOOK_MAX_BYTES = 1_000_000
line_events = line_webhook.Seen()


def now() -> datetime:
    """The moment a LINE question is about.

    The demo's data is a few simulated days, so SORTDESK_DEMO_LOOP names a stretch of one of
    them, "start/end", and the clock plays that stretch over and over through the real day.
    Unset, it is the real time.
    """
    real = datetime.now(BANGKOK).replace(second=0, microsecond=0)
    loop = os.environ.get("SORTDESK_DEMO_LOOP", "").strip()
    if not loop:
        return real
    start, end = (_local(datetime.fromisoformat(part)) for part in loop.split("/"))
    length = max(1, int((end - start).total_seconds() // 60))
    minute = real.hour * 60 + real.minute
    return start + timedelta(minutes=minute % length)


def _bot(authorization: str | None) -> None:
    if not BOT_TOKEN:
        raise HTTPException(status_code=404)
    sent = (authorization or "").removeprefix("Bearer ").strip()
    if not hmac.compare_digest(sent.encode(), BOT_TOKEN.encode()):
        raise HTTPException(status_code=401, detail="wrong bot token")


class LineEvent(BaseModel):
    event: dict[str, Any]


class LineReply(BaseModel):
    messages: list[dict[str, Any]]


class LineAlerts(BaseModel):
    as_of: str
    trip_ids: list[int]
    messages: list[dict[str, Any]]


def _alerts(as_of: datetime, skip: set[int], lang: str) -> tuple[list[tools.TripRisk], line.Message | None]:
    try:
        trips = [t for t in line.at_risk(_lookup(as_of, hours=3, limit=1000)) if t["trip_id"] not in skip]
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail=f"อ่านข้อมูลไม่สำเร็จ: {type(exc).__name__}") from exc
    return trips, (line.alert_message(trips, as_of, BOARD_URL, lang) if trips else None)


def _line_reply(event: dict[str, Any]) -> list[line.Message]:
    """The reply to one LINE event. Each LINE user has the same model limits as a visitor."""
    at = now()

    def ask_one(question: str, who: str) -> dict[str, Any]:
        state, _ = _run_ask(question, at, 3, who)
        return dict(state["answer"])

    return line.messages_for(event, ask_one, lambda lang: _alerts(at, set(), lang)[1], BOARD_URL)


@app.post("/api/line/event")
def line_event(req: LineEvent, authorization: str | None = Header(default=None)) -> LineReply:
    """For n8n: the reply to one LINE webhook event."""
    _bot(authorization)
    return LineReply(messages=_line_reply(req.event))


@app.post("/api/line/webhook")
async def line_webhook_call(
    request: Request, tasks: BackgroundTasks, x_line_signature: str | None = Header(default=None)
) -> dict[str, bool]:
    """LINE calls this. It answers at once, as LINE asks, and replies in the chat afterwards."""
    if not (LINE_SECRET and LINE_TOKEN):
        raise HTTPException(status_code=404)
    body = b""
    async for chunk in request.stream():  # counted as it comes: a chunked call has no content-length to check
        body += chunk
        if len(body) > WEBHOOK_MAX_BYTES:
            raise HTTPException(status_code=413)
    if not line_webhook.signed_by_line(LINE_SECRET, body, x_line_signature):
        raise HTTPException(status_code=401, detail="not signed by LINE")
    # the console's Verify button sends no events
    for event in json.loads(body).get("events", []):
        if line_events.first_time(event.get("webhookEventId")):
            tasks.add_task(line_webhook.reply_to, event, LINE_TOKEN, _line_reply, line_events)
    return {"ok": True}


@app.get("/api/line/alerts")
def line_alerts(
    skip: str = Query("", description="trip ids already sent, comma separated"),
    lang: str = Query("th", pattern="^(th|en)$"),
    authorization: str | None = Header(default=None),
) -> LineAlerts:
    """The push message for trucks that newly look late, or no message when there are none."""
    _bot(authorization)
    try:
        skipped = {int(x) for x in skip.split(",") if x.strip()}
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="skip takes trip ids, e.g. 12,40") from exc
    at = now()
    trips, card = _alerts(at, skipped, lang)
    return LineAlerts(as_of=at.isoformat(), trip_ids=[t["trip_id"] for t in trips], messages=[card] if card else [])


class LineConfirmed(BaseModel):
    outbox_id: int
    retry_key: str  # sent to LINE as X-Line-Retry-Key
    messages: list[dict[str, Any]]


@app.get("/api/line/outbox")
def line_outbox(authorization: str | None = Header(default=None)) -> list[LineConfirmed]:
    """The messages a lead has confirmed on the board and LINE has not had yet."""
    _bot(authorization)
    try:
        rows = outbox.unsent()
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail=f"อ่านข้อมูลไม่สำเร็จ: {type(exc).__name__}") from exc
    return [
        LineConfirmed(
            outbox_id=r["outbox_id"],
            retry_key=r["retry_key"],
            messages=[line.confirmed_message(r["message"], r["approved_at"])],
        )
        for r in rows
    ]


@app.post("/api/line/outbox/{outbox_id}/sent")
def line_outbox_sent(outbox_id: int, authorization: str | None = Header(default=None)) -> dict[str, bool]:
    """n8n reports that LINE accepted the message."""
    _bot(authorization)
    try:
        return {"marked": outbox.mark_sent(outbox_id)}
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail=f"บันทึกไม่สำเร็จ: {type(exc).__name__}") from exc


class LineReport(BaseModel):
    shift_end: str
    messages: list[dict[str, Any]]


@app.get("/api/line/summary")
def line_summary(authorization: str | None = Header(default=None)) -> LineReport:
    """The report of the last shift that has ended, as one card."""
    _bot(authorization)
    ended, _ = summary.shift_period(now() + timedelta(microseconds=1))  # at 23:00 sharp the evening has ended
    try:
        with db.connect() as conn:
            report = summary.end_of_shift(conn, ended)
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail=f"อ่านข้อมูลไม่สำเร็จ: {type(exc).__name__}") from exc
    return LineReport(shift_end=ended.isoformat(), messages=[line.report_message(report, BOARD_URL)])


@app.get("/api/outbox")
def outbox_list() -> list[dict[str, Any]]:
    return outbox.recent()


# The page is the exported Next.js site in web/ (`make web`). It is mounted last so /api wins.
WEB_DIR = Path(os.environ.get("WEB_DIR", Path(__file__).resolve().parents[2] / "web" / "out"))
if WEB_DIR.is_dir():
    app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")
else:

    @app.get("/", response_class=HTMLResponse)
    def missing_page() -> HTMLResponse:
        note = "<p>ยังไม่ได้สร้างหน้าเว็บ รัน make web ก่อน (the page is not built, run make web)</p>"
        return HTMLResponse(note, status_code=503)
