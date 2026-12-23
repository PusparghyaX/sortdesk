"""Does moving people help? python evals/planner.py   (make eval-planner)

Plays the same days three times through the simulator: nobody moves, the earlier one-station rule,
and the CP-SAT plan. Once an hour the policy sees what the desk would show at that minute (queues,
heads, forecast, sorter, trucks), and what it suggests is made and lasts to the end of the shift, as
a confirmed move does. Scored by the parcels that left later than the truck they were promised.

The seed is the same each time, so arrivals, absences and stops are too. No database and no model.
"""

import argparse
import json
import math
from concurrent.futures import ProcessPoolExecutor
from datetime import date, timedelta
from pathlib import Path

import numpy as np
from sortdesk_app.planner import MAX_HEADS, MIN_HEADS, ROLES, Move, hours_to_clear, plan, shift_end
from sortdesk_sim.engine import SimResult, simulate
from sortdesk_sim.scenario import Scenario, default_incidents

HERE = Path(__file__).parent


def one_station_rule(queues: dict, heads: dict) -> list[Move]:
    """The rule the desk used before: send people to the slowest stage from stages clear within the hour."""
    now, moved, receivers = dict(heads), {}, set()
    while True:
        hours = {r: hours_to_clear(r, queues[r], now[r]) for r in ROLES}
        for target in sorted(hours, key=lambda r: hours[r], reverse=True):
            people = 2 - now[target] % 2 if target == "unload" else 1
            if hours[target] <= 1 or now[target] + people > MAX_HEADS[target]:
                continue
            left, donors = dict(now), []
            for _ in range(people):
                able = {r: hours_to_clear(r, queues[r], left[r] - 1) for r in ROLES
                        if r != target and r not in receivers and left[r] > MIN_HEADS[r]}  # fmt: skip
                able = {r: h for r, h in able.items() if h <= 1}
                if not able:
                    break
                donor = min(able, key=lambda r: (able[r], r == "unload"))
                left[donor] -= 1
                donors.append(donor)
            if len(donors) == people:
                break
        else:
            return [{"from_role": a, "to_role": b, "people": n, "hours_before": None, "hours_after": 0.0}
                    for (a, b), n in moved.items()]  # fmt: skip
        receivers.add(target)
        now = {**left, target: now[target] + people}
        for donor in donors:
            moved[donor, target] = moved.get((donor, target), 0) + 1


class Desk:
    """What the desk would show at a minute of a simulated run."""

    def __init__(self, res: SimResult):
        self.res, d = res, res.tables["_debug"]
        self.arrive, self.unload, self.induct, self.final = d["arrive"], d["unload"], d["induct"], d["final"]
        self.promised, self.large = d["promised"], res.tables["parcels"]["size"] == 2

    def queues(self, minute: int) -> dict:
        t = minute * 60
        here = (self.arrive <= t) & (self.arrive > t - 48 * 3600)
        off = (self.unload >= 0) & (self.unload <= t)
        on_belt = (self.induct >= 0) & (self.induct <= t)
        done = (self.final >= 0) & (self.final <= t)
        self.waiting = here & ~done
        by_hand = here & off & ~done & (self.large | on_belt)
        return {"unload": int((here & ~off).sum()), "induct": int((here & off & ~on_belt & ~self.large).sum()),
                "manual_sort": int(by_hand.sum())}  # fmt: skip

    def heads(self, minute: int) -> dict:
        out = dict.fromkeys(ROLES, 0)
        role = {s["staff_id"]: s["role"] for s in self.res.ref.staff}
        for a in self.res.tables["attendance"]:
            start = a["shift_start_min"]
            if a["status"] != "absent" and start + 480 - a["minutes_worked"] <= minute < start + 480:
                if role[a["staff_id"]] in out:
                    out[role[a["staff_id"]]] += 1
        for m in self.res.scenario.staff_moves:
            if m["from_min"] <= minute < m["until_min"]:
                out[m["from_role"]] -= m["people"]
                out[m["to_role"]] += m["people"]
        return out

    def outlook(self, minute: int) -> dict:
        t0, hourly = self.res.scenario.t0, self.res.tables["forecast"]
        arrivals = np.sort(self.arrive[self.waiting])
        trucks = []
        for tr in self.res.tables["out_trips"]:
            if not minute < tr["cutoff_min"] <= minute + 180:
                continue
            own = self.waiting & (self.promised == tr["trip_id"])
            if own.any():
                ahead = int(np.searchsorted(arrivals, self.arrive[own].max(), side="right"))
                cutoff = t0 + timedelta(minutes=tr["cutoff_min"])
                trucks.append({"cutoff": cutoff, "waiting": int(own.sum()), "ahead": ahead})
        steps = [round(hourly[min((minute + 15 * k) // 60, len(hourly) - 1)] / 4) for k in range(12)]
        now = [s for s in self.res.tables["sorter"] if s[0] <= minute < s[1]]
        slow = any(s[2] == "slow" for s in now)
        return {"trucks": trucks, "arrivals": steps, "sorter_down": any(s[2] == "down" for s in now),
                "sorter_rate": self.pace(minute) if slow else None}  # fmt: skip

    def pace(self, minute: int) -> int:
        t = minute * 60
        return int(((self.final > t - 900) & (self.final <= t)).sum()) * 4


def run(policy: str, first: date, last: date, seed: int) -> tuple[SimResult, list[dict]]:
    made: list[dict] = []
    start, days = date(2026, 11, 30), (last - date(2026, 11, 30)).days + 1

    def replay() -> Desk:
        return Desk(simulate(Scenario(days=days + 1, seed=seed, incidents=default_incidents(), staff_moves=list(made))))

    desk = replay()
    for minute in range((first - start).days * 1440, days * 1440, 60):
        if policy == "none" or minute % 1440 in (7 * 60, 15 * 60, 23 * 60):
            continue  # at the changeover the lead first sees who turned up
        at = desk.res.scenario.t0 + timedelta(minutes=minute)
        queues, heads = desk.queues(minute), desk.heads(minute)
        if policy == "rule":
            moves = one_station_rule(queues, heads)
        else:
            moves = plan(queues, heads, at, desk.outlook(minute))["moves"]
        if not moves:
            continue
        until = minute + math.ceil((shift_end(at) - at) / timedelta(minutes=1))
        made += [{"from_min": minute, "until_min": until, "from_role": m["from_role"], "to_role": m["to_role"],
                  "people": m["people"]} for m in moves]  # fmt: skip
        desk = replay()
    return desk.res, made


def score(res: SimResult, first: date, last: date) -> dict:
    """Parcels promised to a truck planned to leave between the first day's start and the last day's end."""
    d, t0 = res.tables["_debug"], res.scenario.start
    lo, hi = (first - t0).days * 1440, ((last - t0).days + 1) * 1440
    leaves = np.array([-1] + [tr["planned_depart_min"] for tr in res.tables["out_trips"]])
    due = leaves[np.maximum(d["promised"], 0)]
    counted = (d["promised"] > 0) & (due >= lo) & (due < hi)
    missed = int((counted & d["missed"]).sum())
    promised = int(counted.sum())
    return {"promised": promised, "missed": missed, "on_time_pct": round(100 - 100 * missed / promised, 1)}


# the 12.12 peak with three different draws of arrivals, absences and stops, and a week without a sale
CASES = [
    ("12.12 peak, seed 7", date(2026, 12, 12), date(2026, 12, 14), 7),
    ("12.12 peak, seed 11", date(2026, 12, 12), date(2026, 12, 14), 11),
    ("12.12 peak, seed 23", date(2026, 12, 12), date(2026, 12, 14), 23),
    ("ordinary week, seed 7", date(2026, 12, 2), date(2026, 12, 9), 7),
]
POLICIES = ("none", "rule", "plan")


def play(job: tuple[tuple, str]) -> dict:
    (_, first, last, seed), policy = job
    res, made = run(policy, first, last, seed)
    return score(res, first, last) | {"people_moved": sum(m["people"] for m in made)}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--workers", type=int, default=3, help="runs at the same time; each needs about 1 GB")
    args = ap.parse_args()
    jobs = [(case, policy) for case in CASES for policy in POLICIES]
    with ProcessPoolExecutor(args.workers) as pool:
        scores = list(pool.map(play, jobs))
    out = []
    for case, (name, first, last, seed) in enumerate(CASES):
        got = dict(zip(POLICIES, scores[case * len(POLICIES) :], strict=False))
        out.append({"case": name, "from": str(first), "to": str(last), "seed": seed, "policies": got})
        print(name, ", ".join(f"{p} {s['on_time_pct']}%" for p, s in got.items()))
    (HERE / "results-planner.json").write_text(json.dumps(out, indent=1) + "\n")


if __name__ == "__main__":
    main()
