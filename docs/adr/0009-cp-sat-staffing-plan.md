# 9. CP-SAT for the staffing plan

Status: accepted (Dec 2026)

The first move rule sent people to the slowest station from stations that would clear within the
hour. It looked only at the queues of that moment, so it did not know which trucks were about to
leave, that more parcels were coming, or that the sorter was stopped.

`app/sortdesk_app/planner.py` now looks ahead in 15-minute steps to the end of the shift (three
hours at most) and lets OR-Tools' CP-SAT choose the heads per hour that make the fewest parcels miss
their truck. The lead confirms only the first hour's moves. The solver runs on one thread with a
limit in its own deterministic time, so the same floor always gets the same plan.

Checked by playing it back through the simulator (`make eval-planner`): once an hour the policy sees
what the desk would show, and its moves are made. On-time share of parcels:

| days | nobody moves | the earlier rule | CP-SAT plan |
| --- | --- | --- | --- |
| 12-14 Dec, seed 7 | 86.3% | 87.7% | 89.0% |
| 12-14 Dec, seed 11 | 80.5% | 78.9% | 80.9% |
| 12-14 Dec, seed 23 | 85.4% | 88.4% | 89.6% |
| 2-9 Dec, seed 7 | 95.9% | 96.2% | 97.4% |

The gain is small on seed 11, where the sorter itself is the limit and no move adds capacity; there
the earlier rule did harm. The test assumes every suggestion is followed at once, in the same
simulated hub the rates come from, so it says the plan is better than the rule, not what a real hub
would gain.

Rejected: a longer hand-written rule. Each thing it had to weigh (trucks, arrivals, pairs of
unloaders, the sorter's own limit) would have been another special case. Also rejected: planning the
whole week, which SPEC.md leaves out.

Also tried: telling the solver how much each truck holds. On the three draws of 12-14 Dec it gave the same
share on two and a difference of 61 in about 39,400 missed parcels on the third, because people cannot make a truck
bigger. So the plan leaves it out and the desk says separately which trucks need an extra one.

Not in the model: who is trained for what, walking time, loading (the data has no loading speed), and
how uncertain the forecast is.
