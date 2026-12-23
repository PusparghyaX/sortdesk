"""Does the desk name the right cause? python evals/causes.py   (make eval-causes)

For every truck with at least 20 parcels that left on a later one, or not at all, the causes the desk would show at its
cut-off (causes.py, role agent_ro) are held against the simulator's answer key (truth schema, role
eval_ro). The key says which incident held up each missed parcel. No model is involved.

A cause is right when the key has it for that truck at all, and missed when the key gives it at least
10% of the truck's missed parcels and the desk does not show it. The limits in causes.py were set on
the first two weeks only; the last two were left for this score. Needs all 28 days: the key has no
parcels of trucks that leave after the simulated period, so its last night is left out. That a truck was full
(tools.truck_space) is no incident and not in the key; evals/risk.py checks it against what was left.
"""

import json
import os
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import date, datetime, time, timedelta
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
from sortdesk_app import causes, db
from sortdesk_app.agent import BANGKOK

HERE = Path(__file__).parent
WEEKS = {"set on": (date(2026, 11, 30), date(2026, 12, 14)), "held out": (date(2026, 12, 14), date(2026, 12, 28))}
MIN_MISSED, MIN_SHARE = 20, 0.1
# the key's incident types in the desk's words; a cancelled truck cannot be seen in the kpi schema
CODE = {
    "sorter_down": "sorter_down",
    "sorter_slow": "sorter_slow",
    "absenteeism": "short_staffed",
    "forecast_miss": "over_plan",
    "late_inbound": "late_inbound",
    "mislabel": "rework",
    "chute_overflow": "rework",
    "trip_cancelled": "trip_cancelled",
}

MISSED = """
select k.trip_id, k.cutoff, count(*)::int as missed
from kpi.parcel_progress p join kpi.truck k on k.trip_id = p.promised_trip_id
left join kpi.truck went on went.trip_id = p.departed_trip_id
-- a parcel sorted early can leave on an earlier truck: that one did not miss anything
where (went.planned_departure > k.planned_departure or p.departed_trip_id is null)
  and k.cutoff >= %s and k.cutoff < %s and k.planned_departure < (select max(cutoff) from kpi.truck)
group by k.trip_id, k.cutoff having count(*) >= %s
order by k.cutoff
"""
KEY = """
select p.promised_trip_id as trip_id, i.type, count(*)::int as n
from truth.parcel_cause c join truth.incident i using (incident_id) join ops.parcel p using (parcel_id)
where p.promised_trip_id is not null
group by 1, 2
"""


def shown(trucks: list[dict]) -> list[set[str]]:
    with db.connect() as conn:
        return [{c["code"] for c in causes.causes_for(conn, t["cutoff"], [t["trip_id"]])[t["trip_id"]]} for t in trucks]


def score(trucks: list[dict], key: dict[int, Counter]) -> dict:
    named, right, due, found = Counter(), Counter(), Counter(), Counter()
    with ProcessPoolExecutor(4) as pool:
        got = [codes for part in pool.map(shown, [trucks[i::8] for i in range(8)]) for codes in part]
    for truck, codes in zip([t for i in range(8) for t in trucks[i::8]], got, strict=True):
        truth = key[truck["trip_id"]]
        main = {c for c, n in truth.items() if n >= MIN_SHARE * truck["missed"]}
        named.update(codes)
        right.update(c for c in codes if truth[c])
        due.update(main)
        found.update(codes & main)
    per_code = {
        c: {"named": named[c], "right": right[c], "in_key": due[c], "found": found[c]} for c in sorted(named | due)
    }
    total = {k: sum(v[k] for v in per_code.values()) for k in ("named", "right", "in_key", "found")}
    return {"trucks": len(trucks), **total, "by_cause": per_code}


def main() -> None:
    report = {}
    with psycopg.connect(os.environ.get("EVAL_DSN", ""), row_factory=dict_row) as conn:
        conn.execute("set statement_timeout = 0")
        last = conn.execute("select max(cutoff) as at from kpi.truck").fetchone()["at"]
        if last < datetime(2026, 12, 27, tzinfo=BANGKOK):
            raise SystemExit("needs all 28 days: make data && make kpi")
        key: dict[int, Counter] = defaultdict(Counter)
        for row in conn.execute(KEY):
            key[row["trip_id"]][CODE[row["type"]]] += row["n"]
        for name, days in WEEKS.items():
            lo, hi = (datetime.combine(d, time(), BANGKOK) for d in days)
            trucks = conn.execute(MISSED, (lo, hi, MIN_MISSED)).fetchall()
            s = report[name] = {"from": str(days[0]), "to": str(days[1] - timedelta(days=1)), **score(trucks, key)}
            print(f"{name}: {s['trucks']} trucks, {s['right']}/{s['named']} causes named were right, "
                  f"{s['found']}/{s['in_key']} causes in the key were named")  # fmt: skip
            for code, c in s["by_cause"].items():
                print(f"  {code}: right {c['right']}/{c['named']}, found {c['found']}/{c['in_key']}")
    (HERE / "results-causes.json").write_text(json.dumps(report, indent=1) + "\n")


if __name__ == "__main__":
    main()
