"""Is a truck the desk calls late really late? python evals/risk.py   (make eval-risk)

Every half hour of the 28 days, each truck that cuts off in the next three hours gets the desk's estimate
(tools.trips_by_risk, role agent_ro). It is held against what happened: how many of the truck's parcels that
were already in the center at that time were still not sorted at its cut-off. Parcels that came in later
are left out, because the estimate says nothing about them. No model is involved.

A truck counts as late in fact with at least 1 parcel left unsorted, and again with at least 20, the same
line evals/causes.py uses. "right" is the share of the late calls that were, "found" the share of
the trucks late in fact that were called so. A truck called "stopped" (no estimate while the sorter is
down) is counted apart. The days are not independent and all come from one simulated center.
"""

import json
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path

from sortdesk_app import db, tools
from sortdesk_app.agent import BANGKOK

HERE = Path(__file__).parent
FIRST_DAY, DAYS = datetime(2026, 12, 1, tzinfo=BANGKOK), 26  # the first day has no day before it, the last none after
EVERY = timedelta(minutes=30)
LEAD = ((0, 30), (30, 60), (60, 120), (120, 180))  # minutes before the cut-off
LEAST = (1, 20)  # parcels left unsorted that make a truck late in fact

LEFT = """
select p.promised_trip_id as trip_id, count(*)::int as unsorted
from kpi.parcel_progress p join kpi.truck k on k.trip_id = p.promised_trip_id
where p.promised_trip_id = any(%(trips)s) and p.arrived_at <= %(as_of)s
  and (p.sorted_at is null or p.sorted_at > k.cutoff)
group by 1
"""


def one_day(day: datetime) -> list[tuple[float, str, int]]:
    """(minutes to the cut-off, the desk's estimate, parcels left unsorted at the cut-off) per truck and time."""
    seen = []
    with db.connect() as conn:
        for step in range(timedelta(days=1) // EVERY):
            as_of = day + step * EVERY
            trips = tools.trips_by_risk(conn, as_of, hours=3, limit=1000)
            ids = [t["trip_id"] for t in trips]
            left = {r["trip_id"]: r["unsorted"] for r in conn.execute(LEFT, {"trips": ids, "as_of": as_of})}
            for t in trips:
                minutes = (t["cutoff"] - as_of) / timedelta(minutes=1)
                seen.append((minutes, t["on_time"], left.get(t["trip_id"], 0)))
    return seen


def score(seen: list[tuple[float, str, int]], least: int) -> dict[str, int]:
    count = Counter((state, unsorted >= least) for _, state, unsorted in seen if state != "stopped")
    called = count["late", True] + count["late", False]
    late = sum(n for (_, in_fact), n in count.items() if in_fact)
    return {"called_late": called, "right": count["late", True], "late_in_fact": late}


def main() -> None:
    with ProcessPoolExecutor(max_workers=3) as pool:
        days = pool.map(one_day, [FIRST_DAY + timedelta(days=i) for i in range(DAYS)])
        seen = [row for day in days for row in day]
    report = {"days": DAYS, "every_minutes": 30, "estimates": len(seen), "left_unsorted": {}}
    for least in LEAST:
        rows = {}
        for lo, hi in LEAD:
            here = [r for r in seen if lo < r[0] <= hi]
            rows[f"{lo}-{hi} min"] = s = score(here, least)
            s["stopped"] = sum(state == "stopped" for _, state, _ in here)
            print(
                f"at least {least:>2} left, {lo:>3}-{hi:<3} min before: called late {s['called_late']}, "
                f"right {s['right'] / s['called_late']:.0%}, found {s['right']}/{s['late_in_fact']}"
            )
        report["left_unsorted"][f"at least {least}"] = rows
    (HERE / "results-risk.json").write_text(json.dumps(report, indent=1) + "\n")


if __name__ == "__main__":
    main()
