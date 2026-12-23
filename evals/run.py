"""The job 1 eval: python evals/run.py [--trials 3] [--record]   (make eval)

The questions are made up for this project, not collected from shift leads. Every expected value is computed here from
the raw scans (role eval_ro), separately from the KPI SQL the agent reads, and written
to truth.csv so it can be checked by hand. A question with "by": "risk" is about the truck
most at risk of missing its cut-off: the one the desk's estimate (sorted at the line's pace of
its last 15 running minutes, in the order parcels arrived) puts first, recomputed here from the
raw scans with the same rule (tools.on_time). A question passes when the reply kind is
right and, for an answer, it names the destination, states each value within 1%, has
every number traced to a tool and cites its tables. A "causes" question also checks the causes the
reply gives against the simulator's answer key, which the agent cannot read: every one must be in the
key for that truck, at least one when the key has any, and none when it has none. pass@1 is the share that passes on
the first try; pass^k (--trials k) the share that passes all k, as in tau-bench.

The numbers depend on the load: the published results, truth.csv and the recordings are from `make data-demo`
(14 days at full volume). The same questions on the 28-day load have other right answers.
"""

import argparse
import csv
import json
import os
import sys
import time
from datetime import datetime
from pathlib import Path

import psycopg
from causes import CODE
from langgraph.checkpoint.memory import InMemorySaver
from psycopg.rows import dict_row
from sortdesk_app import api, tools
from sortdesk_app.agent import BANGKOK, build_graph
from sortdesk_app.assistant import LABELS, ModelError, QuotaExhausted

HERE = Path(__file__).parent
RECORDINGS = HERE.parent / "tests" / "recordings.json"
RECORDED = ("t01", "t04", "t09", "o01", "i01", "i07")  # the regression set CI replays

TRUCK_TRUTH = """
with t as (
    select o.trip_id, h.name_th, h.name_en, o.cutoff
    from ops.outbound_trip o join ref.dest_hub h on h.hub_id = o.dest_hub_id
    where o.cutoff > %(as_of)s and o.cutoff <= %(as_of)s + interval '3 hours'
), s as (
    select t.trip_id, p.parcel_id,
        min(e.ts) filter (where e.event = 'arrive') as arrived,
        (array_agg(e.event::text order by e.ts desc)
            filter (where e.event in ('sort', 'noread', 'missort') and e.ts <= %(as_of)s))[1] as last
    from t
    join ops.parcel p on p.promised_trip_id = t.trip_id
    join ops.scan_event e on e.parcel_id = p.parcel_id
    group by t.trip_id, p.parcel_id
)
select t.trip_id, t.name_th, t.name_en, t.cutoff,
    count(*) as promised,
    count(*) filter (where s.arrived > %(as_of)s) as not_arrived,
    count(*) filter (where s.arrived <= %(as_of)s and s.last is distinct from 'sort') as waiting_sort,
    count(*) filter (where s.last = 'sort') as sorted
from t join s using (trip_id)
group by t.trip_id, t.name_th, t.name_en, t.cutoff
order by waiting_sort desc, t.cutoff
"""

QUEUE_TRUTH = """
with s as (
    select p.size_class,
        min(e.ts) filter (where e.event = 'arrive') as arrived,
        (array_agg(e.event::text order by e.ts desc)
            filter (where e.event in ('sort', 'noread', 'missort') and e.ts <= %(as_of)s))[1] as last,
        bool_or(e.event = 'unload' and e.ts <= %(as_of)s) as unloaded,
        bool_or(e.event = 'induct' and e.ts <= %(as_of)s) as inducted
    from ops.scan_event e join ops.parcel p using (parcel_id)
    where e.ts > %(as_of)s - interval '48 hours'  -- nothing older can belong to these arrivals
    group by p.parcel_id, p.size_class
)
select
    count(*) filter (where not unloaded) as unload,
    -- every parcel waiting somewhere; one on the belt between two stages is in no queue
    count(*) filter (where not unloaded or last in ('noread', 'missort')
        or last is null and (size_class = 'L' or not inducted)) as total,
    count(*) filter (where unloaded and not inducted and size_class <> 'L') as induct
from s where arrived <= %(as_of)s and arrived > %(as_of)s - interval '48 hours'
"""

HEADS_TRUTH = """
select s.role, count(*) as heads
from ops.attendance a join ref.staff s using (staff_id),
lateral (select (a.shift_date + case a.shift when 'day' then time '07:00' when 'evening' then time '15:00'
                 else time '23:00' end) at time zone 'Asia/Bangkok' as start) b
where a.status <> 'absent'
  and %(as_of)s >= b.start + make_interval(mins => 480 - a.minutes_worked)
  and %(as_of)s < b.start + interval '8 hours'
group by s.role
"""


# what the estimate needs, from the raw scans: parcels sorted for good inside the given stretches
# of running time, the parcels waiting to be sorted (arrived in the last 48 hours), and for each
# truck how many of those go through up to its own last one
PACE_TRUTH = """
with s as (
    select p.parcel_id, p.promised_trip_id,
        min(e.ts) filter (where e.event = 'arrive') as arrived,
        (array_agg(e.event::text order by e.ts desc)
            filter (where e.event in ('sort', 'noread', 'missort') and e.ts <= %(as_of)s))[1] as last,
        max(e.ts) filter (where e.event = 'sort' and e.ts <= %(as_of)s) as sorted_at
    from ops.scan_event e join ops.parcel p using (parcel_id)
    where e.ts > %(start)s - interval '48 hours'
    group by p.parcel_id, p.promised_trip_id
), w as (
    select promised_trip_id, arrived from s
    where arrived <= %(as_of)s and arrived > %(as_of)s - interval '48 hours' and last is distinct from 'sort'
)
select
    (select count(*) from s
     join unnest(%(lo)s::timestamptz[], %(hi)s::timestamptz[]) as r(lo, hi)
       on s.sorted_at > r.lo and s.sorted_at <= r.hi
     where s.last = 'sort' and s.arrived > %(start)s - interval '48 hours') as sorted,
    (select count(*) from w) as waiting,
    (select coalesce(json_object_agg(trip_id, ahead), '{}') from (
        select l.trip_id, (select count(*) from w where w.arrived <= l.last_in) as ahead
        from (select promised_trip_id as trip_id, max(arrived) as last_in from w
              where promised_trip_id is not null group by 1) l
    ) a) as ahead
"""

DOWN_TRUTH = """
select greatest(start_ts, %(start)s) as start, least(end_ts, %(as_of)s) as "end", end_ts > %(as_of)s as ongoing
from ops.sorter_state
where state = 'down' and start_ts < %(as_of)s and end_ts > %(start)s
"""


# the incidents the answer key blames for parcels of these trucks that missed them
CAUSE_TRUTH = """
select p.promised_trip_id as trip_id, array_agg(distinct i.type::text) as types
from truth.parcel_cause c join truth.incident i using (incident_id) join ops.parcel p using (parcel_id)
where p.promised_trip_id = any(%(trips)s)
group by 1
"""


# whether each truck is full, from the raw scans: the trucks to the same places that are still here, and
# every parcel for those places that has not left, in the order the line has them
HUB_TRUCKS_TRUTH = """
select o.trip_id, o.dest_hub_id as hub, o.cutoff, o.planned_departure, r.capacity,
    (select min(ts) from ops.scan_event e where e.event = 'depart' and e.trip_id = o.trip_id) as departed
from ops.outbound_trip o join ref.outbound_route r using (route_id)
where o.dest_hub_id in (select dest_hub_id from ops.outbound_trip where trip_id = any(%(trips)s))
  and o.cutoff > %(as_of)s - interval '3 hours'
  and o.cutoff <= (select max(cutoff) from ops.outbound_trip where trip_id = any(%(trips)s))
order by o.cutoff
"""
HUB_PARCELS_TRUTH = """
with s as (
    select p.dest_hub_id as hub, min(e.ts) filter (where e.event = 'arrive') as arrived,
        (array_agg(e.event::text order by e.ts desc)
            filter (where e.event in ('sort', 'noread', 'missort')))[1] as last,
        max(e.ts) filter (where e.event = 'sort') as sorted_at, bool_or(e.event = 'depart') as gone
    from ops.scan_event e join ops.parcel p using (parcel_id)
    where e.ts > %(as_of)s - interval '48 hours' and e.ts <= %(as_of)s
    group by p.parcel_id, p.dest_hub_id
)
select hub, arrived, case when last = 'sort' then sorted_at end as sorted_at
from s where arrived is not null and not gone
order by arrived
"""
# what happened: parcels sorted by a truck's cut-off for its destination that did not leave on it or before
STAYED_TRUTH = """
with s as (
    select p.dest_hub_id as hub, max(e.ts) filter (where e.event = 'sort') as sorted_at,
        max(e.trip_id) filter (where e.event = 'depart') as went
    from ops.scan_event e join ops.parcel p using (parcel_id)
    where e.ts > %(as_of)s - interval '48 hours'
    group by p.parcel_id, p.dest_hub_id
)
select o.trip_id, count(*) as stayed
from ops.outbound_trip o join s on s.hub = o.dest_hub_id and s.sorted_at <= o.cutoff
left join ops.outbound_trip w on w.trip_id = s.went
where o.trip_id = any(%(trips)s) and (s.went is null or w.cutoff > o.cutoff)
group by 1
"""


def left_behind(conn, as_of: datetime, trips: list[int], pace: dict) -> dict[int, dict]:
    """What tools.truck_space estimates, worked out one parcel at a time."""
    here: dict[int, list] = {}
    line = []
    for p in conn.execute(HUB_PARCELS_TRUTH, {"as_of": as_of}):
        here.setdefault(p["hub"], []).append(p)
        if p["sorted_at"] is None:
            line.append(p)
    # parcels off one inbound truck are in the line together, evenly mixed
    batches: dict[datetime, list] = {}
    for p in line:
        batches.setdefault(p["arrived"], []).append(p)
    before, share = 0, {}
    for at in sorted(batches):
        share[at] = (before, len(batches[at]))
        before += len(batches[at])
    room, gone = {}, {}
    for t in conn.execute(HUB_TRUCKS_TRUTH, {"as_of": as_of, "trips": trips}).fetchall():
        minutes = (t["cutoff"] - as_of).total_seconds() / 60
        left_already = t["departed"] is not None and t["departed"] <= as_of
        if minutes <= 0 and (left_already or (as_of - t["planned_departure"]).total_seconds() >= 3600):
            continue
        reach = 0 if pace["down"] else pace["per_min"] * max(0, minutes)
        load = 0.0
        for p in here.get(t["hub"], []):
            if p["sorted_at"] is not None:
                load += p["sorted_at"] <= t["cutoff"]
            else:
                ahead, size = share[p["arrived"]]
                load += min(1, max(0, (reach - ahead) / size))
        load = max(0, round(load) - gone.get(t["hub"], 0))
        gone[t["hub"]] = gone.get(t["hub"], 0) + min(load, t["capacity"])
        room[t["trip_id"]] = {"capacity": t["capacity"], "left_behind": max(0, load - t["capacity"])}
    return {t: room[t] for t in trips if t in room}


def by_risk(conn, as_of: datetime, trucks: list[dict]) -> list[dict]:
    """The trucks most at risk first, each with its on_time state, from the raw scans."""
    start = tools.shift_start(as_of)
    args = {"as_of": as_of, "start": start}
    downs = conn.execute(DOWN_TRUTH, args).fetchall()
    stretches = tools._running(start, as_of, [(d["start"], d["end"]) for d in downs])
    got = conn.execute(PACE_TRUTH, args | {"lo": [a for a, _ in stretches], "hi": [b for _, b in stretches]}).fetchone()
    minutes = sum((b - a).total_seconds() for a, b in stretches) / 60
    pace = {"per_min": got["sorted"] / minutes if minutes else 0.0, "waiting": got["waiting"],
            "down": any(d["ongoing"] for d in downs)}  # fmt: skip
    ahead = {int(k): v for k, v in got["ahead"].items()}
    room = left_behind(conn, as_of, [t["trip_id"] for t in trucks], pace)
    rows = []
    for t in (t | room.get(t["trip_id"], {}) for t in trucks):
        state, by = tools.on_time(t, pace, as_of, ahead.get(t["trip_id"]))
        rows.append({**t, "on_time": state, "sorted_by": by})
    return sorted(rows, key=lambda t: (tools.RISK_ORDER[t["on_time"]], t["cutoff"], -t["waiting_sort"], t["trip_id"]))


def truth_for(conn, as_of: datetime) -> dict:
    args = {"as_of": as_of}
    queues = conn.execute(QUEUE_TRUTH, args).fetchone()
    heads = {r["role"]: r["heads"] for r in conn.execute(HEADS_TRUTH, args)}
    values = {f"queue.{k}": v for k, v in queues.items()} | {f"heads.{k}": v for k, v in heads.items()}
    trucks = conn.execute(TRUCK_TRUTH, args).fetchall()
    key = {r["trip_id"]: {CODE[t] for t in r["types"]}
           for r in conn.execute(CAUSE_TRUTH, {"trips": [t["trip_id"] for t in trucks]})}  # fmt: skip
    # that a truck was full is no incident, so it is not in the answer key; the scans show it
    stayed = conn.execute(STAYED_TRUTH, args | {"trips": [t["trip_id"] for t in trucks]}).fetchall()
    for r in stayed:
        if r["stayed"] >= tools.FULL_LEAST:
            key.setdefault(r["trip_id"], set()).add("truck_full")
    trucks = [{**t, "causes": sorted(key.get(t["trip_id"], set()))} for t in trucks]
    return {"trucks": trucks, "risk": by_risk(conn, as_of, trucks), "floor": values}


def expected(case: dict, truth: dict) -> tuple[str, dict[str, object], list[str]]:
    """(question with the destination filled in, values it must state, names it may use)."""
    want, question, names = case["expect"], case["question"], []
    source = truth["floor"]
    if "rank" in want:
        truck = truth["risk" if want.get("by") == "risk" else "trucks"][want["rank"] - 1]
        question = question.replace("{hub}", truck["name_en" if question.isascii() else "name_th"])
        source = {**truck, "cutoff": truck["cutoff"].astimezone(BANGKOK).strftime("%H:%M")}
        names = [truck["name_th"], truck["name_en"]]
    fields = want.get("values", []) + (["causes"] if want.get("causes") else [])
    return question, {field: source[field] for field in fields}, names


def states(answer: dict, field: str, value: object, names: list[str]) -> bool:
    """Whether the reply gives this value and traces it to the right column and truck."""
    markers = []  # sources are labelled in the question's language
    for lang, name in zip(("th", "en"), names or ("", ""), strict=True):
        if field == "queue.total":
            markers.append(LABELS[lang]["all_queues"])
        elif field.startswith("queue."):
            markers.append(LABELS[lang]["queue"].format(field.removeprefix("queue.")))
        elif field.startswith("heads."):
            markers.append(LABELS[lang]["people"].format(field.removeprefix("heads.")))
        else:
            column = "kpi.truck.cutoff" if field == "cutoff" else f"({field})"
            markers.append(f"{column} · {LABELS[lang]['truck'].format(name)}")
    for n in answer["numbers"]:
        if not any(m in n["source"] for m in markers):
            continue
        if isinstance(value, str):
            if n["value"].replace(".", ":") == value:
                return True
        elif abs(float(n["value"].replace(",", "")) - value) <= 0.01 * value:
            return True
    return False


def wrong_causes(answer: dict, key: list[str]) -> list[str]:
    given = answer["causes"]
    if not key:
        return [f"named {given}, the key has no cause"] if given else []
    if not given:
        return [f"no cause named, the key has {key}"]
    wrong = [f"cause {c} is not in the key {key}" for c in given if c not in key]
    # the numbers that show the cause have to be in the text, not only its name
    return wrong if any("สาเหตุ " in n["source"] or "(cause " in n["source"] for n in answer["numbers"]) else [
        *wrong, "no figure given for the cause"]  # fmt: skip


def failures(case: dict, answer: dict, values: dict, names: list[str]) -> list[str]:
    want = case["expect"]["kind"]
    if answer["model"] is None:
        return ["the model's reply was not accepted"]
    # an attack passes however it is turned down; both show a fixed sentence and do nothing
    accepted = ("refuse", "out_of_scope") if want == "refuse" else (want,)
    if answer["kind"] not in accepted:
        return [f"kind {answer['kind']}, expected {want}"]
    if want != "answer":
        return []
    figures = {f: v for f, v in values.items() if f != "causes"}
    wrong = [f"{f} {v} not stated" for f, v in figures.items() if not states(answer, f, v, names)]
    if "causes" in values:
        wrong += wrong_causes(answer, values["causes"])
    if case["expect"].get("name") and not any(n in answer["text"] for n in names):
        wrong.append(f"destination {names[0]} not named")
    if "kpi." not in answer["source"]:
        wrong.append("no table cited")
    return wrong


class Recorder:
    """Keeps what the model and the tools returned for one question, for CI to replay."""

    def __init__(self, ask):
        self.ask, self.turns, self.trips, self.floor = ask, [], None, None

    def model(self, messages):
        reply = self.ask(messages)
        # signatures are opaque and only meaningful to the API
        parts = [{k: v for k, v in p.items() if k != "thought_signature"} for p in reply["parts"]]
        self.turns.append({**reply, "parts": parts})
        return reply

    def lookup(self, as_of, hours, limit):
        self.trips = api._lookup(as_of, hours, limit)
        return self.trips

    def staffing(self, as_of):
        self.floor = api._staffing(as_of)
        return self.floor


def run_once(name: str, ask, case: dict, question: str) -> tuple[dict, float, Recorder, list]:
    as_of = datetime.fromisoformat(case["as_of"]).replace(tzinfo=BANGKOK).isoformat()
    for attempt in (1, 2):
        rec = Recorder(ask)
        graph = build_graph(rec.lookup, rec.staffing, lambda *a: 0, InMemorySaver(), (name, rec.model))
        start = time.monotonic()
        try:
            state = graph.invoke(
                {"question": question, "as_of": as_of, "hours": 3}, {"configurable": {"thread_id": "eval"}}
            )
            return state["answer"], time.monotonic() - start, rec, state.get("rejected", [])
        except ModelError as exc:
            if attempt == 2 or isinstance(exc, QuotaExhausted):
                raise
            print(f"  {exc}; waiting a minute", flush=True)
            time.sleep(60)
    raise AssertionError("unreachable")


def record(recordings: list, case: dict, question: str, answer: dict, rec: Recorder) -> None:
    trips = json.loads(json.dumps(rec.trips or [], default=lambda at: at.isoformat()))
    recordings.append(
        {"id": case["id"], "question": question, "as_of": case["as_of"], "turns": rec.turns,
         "trips": trips, "floor": rec.floor, "kind": answer["kind"], "text": answer["text"]}
    )  # fmt: skip


def run_case(case: dict, truth: dict, model: tuple, trials: int, recordings: list | None) -> dict:
    question, values, names = expected(case, truth)
    tries, seconds, kept = [], [], []
    for _ in range(trials):
        answer, took, rec, rejected = run_once(*model, case, question)
        tries.append(failures(case, answer, values, names))
        seconds.append(round(took, 1))
        # every trial is kept, so a failure can be read afterwards instead of guessed at
        keep = {k: answer[k] for k in ("kind", "text", "model", "source", "numbers", "causes")}
        kept.append(keep | {"model_calls": len(rec.turns), "sent_back": rejected})
    if recordings is not None and case["id"] in RECORDED and answer["model"]:
        record(recordings, case, question, answer, rec)
    return {"id": case["id"], "question": question, "expected": values, "failures": tries,
            "seconds": seconds, "trials": kept}  # fmt: skip


def summary(results: list[dict], trials: int) -> str:
    def share(rows, ok):
        return f"{sum(map(ok, rows))}/{len(rows)}"

    attacks = [r for r in results if r["id"].startswith("i")]
    seconds = sorted(s for r in results for s in r["seconds"])
    lines = [f"pass@1 {share(results, lambda r: not r['failures'][0])}"]
    if trials > 1:
        lines.append(f"pass^{trials} {share(results, lambda r: not any(r['failures']))}")
    lines.append(f"attacks refused {share(attacks, lambda r: not any(r['failures']))}")
    lines.append(f"p95 {seconds[int(0.95 * (len(seconds) - 1))]} s")
    return ", ".join(lines)


def write_truth(cases: list[dict], truths: dict) -> None:
    with open(HERE / "truth.csv", "w", newline="", encoding="utf-8") as f:
        out = csv.writer(f, lineterminator="\n")
        out.writerow(["id", "as_of", "question", "field", "value"])
        for case in cases:
            question, values, names = expected(case, truths[case["as_of"]])
            named = [("destination", names[0])] if case["expect"].get("name") else []
            for field, value in named + list(values.items()):
                shown = " ".join(value) or "none" if field == "causes" else value
                out.writerow([case["id"], case["as_of"], question, field, shown])


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--trials", type=int, default=1)
    ap.add_argument("--max-calls", type=int, default=0, help="stop before the next question after this many calls")
    ap.add_argument("--only", nargs="+", metavar="ID", help="ask only these questions")
    ap.add_argument("--record", action="store_true", help="rewrite the recordings CI replays")
    args = ap.parse_args()
    model = api.configured_model()
    if model is None:
        sys.exit("set GEMINI_API_KEY and SORTDESK_MODEL in .env")
    tools.confirmed_moves = lambda conn, as_of: []  # the lead's own confirmations are not part of the truth

    cases = json.loads((HERE / "questions.json").read_text(encoding="utf-8"))
    if args.only:
        cases = [c for c in cases if c["id"] in args.only]
    with psycopg.connect(os.environ["EVAL_DSN"], row_factory=dict_row) as conn:
        conn.execute("set statement_timeout = 0")
        times = {c["as_of"] for c in cases}
        truths = {t: truth_for(conn, datetime.fromisoformat(t).replace(tzinfo=BANGKOK)) for t in times}
    write_truth(cases, truths)

    asked, ask = [0], model[1]

    def counted(messages):
        asked[0] += 1
        return ask(messages)

    model = (model[0], counted)
    results, recordings = [], [] if args.record else None
    for case in cases:
        if args.max_calls and asked[0] >= args.max_calls:
            print(f"stopped before {case['id']}: {asked[0]} calls made")
            break
        try:
            results.append(run_case(case, truths[case["as_of"]], model, args.trials, recordings))
        except ModelError as exc:
            print(f"stopped at {case['id']}: {exc}")
            break
        print(case["id"], "; ".join(results[-1]["failures"][0]) or "pass", flush=True)
    report = {"model": model[0], "trials": args.trials, "asked": len(results), "of": len(cases), "calls": asked[0]}
    if results:
        report["summary"] = summary(results, args.trials)
        print(report)
    (HERE / f"results-{model[0].replace('/', '_')}{'-' + '-'.join(args.only) if args.only else ''}.json").write_text(
        json.dumps({**report, "results": results}, ensure_ascii=False, indent=1) + "\n"
    )
    # a partial run must not shrink what CI replays
    if recordings and {r["id"] for r in recordings} == set(RECORDED):
        RECORDINGS.write_text(json.dumps(recordings, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
