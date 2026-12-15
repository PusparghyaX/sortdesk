"""The shift lead's assistant, as a LangGraph graph (ADR-003).

    trucks: lookup   -> compose -> (nothing to send) end
    moves:  staffing -> suggest -> approval (waits for the lead) -> rejected: end
                                                                -> approved: queue -> end

Both paths end in the same gate. There is no language model yet: answers are built from
fixed queries. The only way to reach `queue` is through the interrupt in `approval`.
"""

from collections.abc import Callable
from datetime import datetime
from typing import Any, TypedDict, cast
from zoneinfo import ZoneInfo

from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langgraph.types import interrupt

from .outbox import Effect
from .planner import Behind, Move, shift_end, still_behind, suggest_moves
from .tools import SOURCE, TripRisk

BANGKOK = ZoneInfo("Asia/Bangkok")
SIMULATED_TAG = "[ข้อมูลจำลอง]"
ROLE_TH = {"unload": "ขนลง", "induct": "ป้อนสายพาน", "manual_sort": "คัดมือ"}
MOVES_SOURCE = "kpi.parcel_progress, kpi.staff_on_shift, kpi.confirmed_move"


class Answer(TypedDict):
    question: str
    as_of: str
    text: str
    trips: list[TripRisk]
    source: str
    model: str | None


class MovesAnswer(TypedDict):
    as_of: str
    text: str
    moves: list[Move]
    queues: dict[str, int]
    heads: dict[str, int]
    source: str
    model: str | None


class Floor(TypedDict):
    queues: dict[str, int]
    heads: dict[str, int]  # with the confirmed moves already applied
    confirmed: list[Move]  # this shift's, in effect at as_of
    seen: int  # how many confirmations that is


class State(TypedDict, total=False):
    kind: str  # "moves", otherwise the truck question
    question: str
    as_of: str
    hours: int
    trips: list[TripRisk]
    floor: Floor
    answer: Answer | MovesAnswer
    draft: str | None
    approved: bool
    outbox_id: int


def _hhmm(ts: datetime) -> str:
    return ts.astimezone(BANGKOK).strftime("%H:%M")


def answer(question: str, as_of: datetime, trips: list[TripRisk], hours: int = 3) -> Answer:
    when = f"ณ {_hhmm(as_of)}"
    if not trips:
        text = f"{when} ไม่มีรถที่ตัดรอบภายใน {hours} ชั่วโมงข้างหน้า"
    elif trips[0]["waiting_sort"] == 0 and all(t["not_arrived"] == 0 for t in trips):
        text = f"{when} รถทุกคันที่ตัดรอบภายใน {hours} ชั่วโมงข้างหน้าคัดของครบแล้ว"
    else:
        top = trips[0]
        text = (
            f"{when} รถที่ยังมีของรอคัดมากที่สุดคือรถไป{top['hub_th']} ตัดรอบ {_hhmm(top['cutoff'])} "
            f"ยังรอคัด {top['waiting_sort']:,} จาก {top['promised']:,} ชิ้น"
        )
        if top["not_arrived"]:
            text += f" และยังไม่ถึงศูนย์อีก {top['not_arrived']:,} ชิ้น"
    return {
        "question": question,
        "as_of": as_of.astimezone(BANGKOK).isoformat(),
        "text": text,
        "trips": trips,
        "source": SOURCE,
        "model": None,
    }


def draft_message(as_of: datetime, trips: list[TripRisk]) -> str | None:
    """The message to the sorting team, or None when nothing is waiting.

    TODO: decide when a truck is worth a message. Any waiting parcel counts for now.
    """
    if not trips or trips[0]["waiting_sort"] == 0:
        return None
    top = trips[0]
    return (
        f"{SIMULATED_TAG} ณ {_hhmm(as_of)} รถไป{top['hub_th']} ตัดรอบ {_hhmm(top['cutoff'])} "
        f"ยังรอคัด {top['waiting_sort']:,} ชิ้น ขอให้ทีมคัดเร่งของเที่ยวนี้"
    )


def _list_moves(moves: list[Move]) -> str:
    return " และ ".join(f"{ROLE_TH[m['from_role']]} → {ROLE_TH[m['to_role']]} {m['people']} คน" for m in moves)


def _describe_moves(moves: list[Move]) -> str:
    """ "ย้าย คัดมือ 1 คนไปป้อนสายพาน (เคลียร์ใน 1.4 → 0.9 ชม.)", grouped by where people go."""
    parts = []
    for target in dict.fromkeys(m["to_role"] for m in moves):
        into = [m for m in moves if m["to_role"] == target]
        givers = " และ ".join(f"{ROLE_TH[m['from_role']]} {m['people']} คน" for m in into)
        before = into[0]["hours_before"]
        was = "ไม่มีคนทำ" if before is None else f"{before} ชม."
        parts.append(f"ย้าย{givers}ไป{ROLE_TH[target]} (เวลาเคลียร์คิว {was} → {into[0]['hours_after']} ชม.)")
    return " ".join(parts)


def _compose_trucks(state: State) -> State:
    as_of = datetime.fromisoformat(state["as_of"])
    return {
        "answer": answer(state["question"], as_of, state["trips"], hours=state["hours"]),
        "draft": draft_message(as_of, state["trips"]),
    }


def _moves_text(when: str, moves: list[Move], behind: list[Behind]) -> str:
    if not moves and not behind:
        return f"{when} ไม่ต้องย้ายคน ทุกจุดเคลียร์คิวได้ในหนึ่งชั่วโมง (ยังไม่นับของที่กำลังจะมาถึง)"
    text = f"{when} แนะนำ: {_describe_moves(moves)}" if moves else f"{when} ไม่มีคำแนะนำย้ายคน"
    for stage in behind:
        need = "ไม่มีคนทำ" if stage["hours"] is None else f"ยังต้องใช้ {stage['hours']} ชม."
        full = " (สถานีเต็มแล้ว เพิ่มคนไม่ช่วย)" if stage["full"] else ""
        text += f" · {ROLE_TH[stage['role']]}{need}{full}"
    return f"{text} (ยังไม่นับของที่กำลังจะมาถึง)"


def _compose_moves(state: State) -> State:
    as_of = datetime.fromisoformat(state["as_of"])
    floor = state["floor"]
    queues, heads, confirmed = floor["queues"], floor["heads"], floor["confirmed"]
    when = f"ณ {_hhmm(as_of)}"
    moves: list[Move] = []
    if not heads:
        text = f"{when} ไม่มีข้อมูลคนเข้างาน จึงแนะนำการย้ายคนไม่ได้"
    else:
        moves = suggest_moves(queues, heads)
        text = _moves_text(when, moves, still_behind(queues, heads, moves))
    if confirmed:
        text += f" · นับการย้ายที่ยืนยันแล้ว: {_list_moves(confirmed)}"
    draft = f"{SIMULATED_TAG} {when} ขอให้{_describe_moves(moves)}" if moves else None
    result: MovesAnswer = {
        "as_of": as_of.astimezone(BANGKOK).isoformat(),
        "text": text,
        "moves": moves,
        "queues": queues,
        "heads": heads,
        "source": MOVES_SOURCE,
        "model": None,
    }
    return {"answer": result, "draft": draft}


def _effect(state: State) -> Effect | None:
    """What queueing this answer changes on the floor; the truck message changes nothing."""
    if state.get("kind") != "moves":
        return None
    as_of = datetime.fromisoformat(state["as_of"])
    return {
        "moves": cast(MovesAnswer, state["answer"])["moves"],
        "since": state["as_of"],
        "until": shift_end(as_of).isoformat(),
        "seen": state["floor"]["seen"],
    }


def _approval(state: State) -> State:
    # The graph stops here. This node runs again on resume, so it must not do anything else.
    decision = interrupt({"message": state["draft"]})
    return {"approved": decision is True}


def build_graph(
    lookup: Callable[[datetime, int], list[TripRisk]],
    staffing: Callable[[datetime], Floor],
    queue: Callable[[str, str, Effect | None], int],
    checkpointer: BaseCheckpointSaver[Any],
) -> CompiledStateGraph[State, Any, State, State]:
    """`lookup` and `staffing` read the floor; `queue(thread_id, message, effect)` stores an approved message."""

    def lookup_node(state: State) -> State:
        return {"trips": lookup(datetime.fromisoformat(state["as_of"]), state["hours"])}

    def staffing_node(state: State) -> State:
        return {"floor": staffing(datetime.fromisoformat(state["as_of"]))}

    def queue_node(state: State, config: RunnableConfig) -> State:
        message = state["draft"]
        assert message is not None
        return {"outbox_id": queue(config["configurable"]["thread_id"], message, _effect(state))}

    graph = StateGraph(State)
    graph.add_node("lookup", lookup_node)
    graph.add_node("compose", _compose_trucks)
    graph.add_node("staffing", staffing_node)
    graph.add_node("suggest", _compose_moves)
    graph.add_node("approval", _approval)
    graph.add_node("queue", queue_node)
    graph.add_conditional_edges(
        START, lambda s: "staffing" if s.get("kind") == "moves" else "lookup", ["staffing", "lookup"]
    )
    graph.add_edge("lookup", "compose")
    graph.add_edge("staffing", "suggest")
    for composed in ("compose", "suggest"):
        graph.add_conditional_edges(composed, lambda s: "approval" if s.get("draft") else END, ["approval", END])
    graph.add_conditional_edges("approval", lambda s: "queue" if s.get("approved") else END, ["queue", END])
    graph.add_edge("queue", END)
    return graph.compile(checkpointer=checkpointer)
