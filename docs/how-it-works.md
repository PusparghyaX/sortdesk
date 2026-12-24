# How it works

What each part of the desk does, what it is based on and where it stops. How often it is right is in
[results.md](results.md); the tables are in [data.md](data.md).

```
simulator -> ref, ops -> dbt -> kpi -> estimates, planner, assistant -> page and LINE
                                                 |
                                      the lead confirms -> app.outbox -> n8n -> LINE
```

## Who may do what

Three database roles keep the parts apart.

| role | can |
| --- | --- |
| `agent_ro` | `select` on `kpi` only, 5 s per statement |
| `outbox_writer` | write `app.outbox` and set `sent_at`, and keep the accounts, the hub's settings and the handover notes |
| `eval_ro` | read everything, including the answer key |

Every query takes the time it is asked about and reads nothing after it. A truck's final status is
left out of `kpi`, so nothing on the page can know how the night ended. The 5 s limit holds because
the agent runs fixed queries; a role that wrote its own SQL could raise it ([ADR
8](adr/0008-containers-and-kpi-schema.md)).

## Which trucks will miss

`floor.py` looks ahead over the floor as it stands. Each inbound truck takes one dock until it is
empty and the others wait their turn, what comes off goes to the belt or to manual sort, and each
works first in, first out at the speed of the people there. After a shift change the people planned
for the next shift take over. The belt's own measured speed counts once it has been busy for a
while. That gives the time each truck's parcels will be sorted, and how many will miss its cut-off:
from 10 the truck is late, below that it is tight. While the sorter is stopped nothing is promised.

Trucks that will miss their cut-off, will fill up, or cannot be estimated come first, then the ones
that only just make it, earliest cut-off first in each group. The estimate is made once, and the
page, the assistant and LINE all show it. It covers sorting only. It says nothing about parcels that
have not arrived, or about loading.

### When a truck is full

A truck takes whatever is sorted for its destination, whichever truck was promised. Parcels that
missed an earlier one are 9% of those that leave, and they take room from the next. `truck_space`
adds up what is sorted and still here with what the line will sort by the cut-off, fills the trucks
before it first, and compares the rest with what the truck holds. From 20 parcels that will not fit,
the truck is called full.

This matters because 68% of the parcels that miss their truck were sorted in time. Faster sorting
does nothing for those, so the desk asks for an extra truck instead of more people.

## Why a truck is late

`causes.py` looks at the truck's own unsorted parcels: where they wait, since when, and what
happened on the floor in that time. It can name a sorter stop, a slow sorter, missing people, more
parcels than planned, a late inbound truck, bad labels, or a full truck. A cause is named only when
it holds up at least a tenth of those parcels. With none, the answer says that the parcels are
waiting their turn.

## The staffing plan

The plan starts from the parcels and people at unloading, induct and manual sort, the trucks that
cut off in the next three hours and what is queued ahead of each, the volume forecast and the state
of the sorter. OR-Tools' CP-SAT picks the heads for each hour, to the end of the shift or three
hours at most, that make the fewest parcels miss their truck.

Only the first hour's moves are put to the lead, with how many more parcels should make their truck
and how many will still miss it. The later hours are shown because they will change. The plan assumes average speed
and that everyone can do all three jobs, and it leaves out loading. Why CP-SAT, and how it was
tested: [ADR 9](adr/0009-cp-sat-staffing-plan.md).

A confirmed move counts in the heads from the time it was asked about until that shift ends (07:00,
15:00 or 23:00). A suggestion made before another move of the same shift was confirmed can no longer
be confirmed. At the real time, a plan can be confirmed for 15 minutes.

## Orders for one truck

A truck that will leave parcels behind can be opened on the board, or named in the chat, and given
an order: sort its parcels first, hold it for 10, 20 or 30 minutes, or ask for an extra truck. Each
says how many parcels miss the truck without it and with it, and the one that helps most comes first
(`GET /api/trucks/<id>/orders`). Sorting a truck first helps only what is already on the floor.

The data is recorded, so nobody on the floor carries an order out. The page that gave it shows what
it should bring instead: `POST /api/outcome` replays the orders over the recorded floor
(`outcome.py`), and what will miss each truck, the queue and the pace change from then on. It is an
estimate and nothing is written. The assistant's answers and LINE go on reading the record, and the
page says so under an answer.

## Confirming

Every order waits at a LangGraph interrupt until the lead confirms it. A rejected one leaves the
outbox empty. The model never words or sends an outgoing message: it is a fixed sentence with the
plan's figures. `tests/test_e2e.py` drives the page in Chromium from the question to a confirmed
move and checks that nothing is queued before the confirmation.

## The assistant

The trucks due in the next three hours and the floor (queues, people) are read first and put in the
message, so most questions take one model call. The model has two functions: `trucks`, to read again
for a different number of hours, and `reply`. The server fixes the time asked about.

A real exchange, from [the published eval run](../evals/results-gemini-3.1-flash-lite.json)
(question t02, trial 2):

> **Which truck is most at risk of missing its cut-off, and why?**
>
> The Uttaradit truck is most at risk of missing its 21:00 cut-off with 36 parcels waiting to be
> sorted. It is late because the sorter stopped from 19:55 until 20:30 and 4 of the 6 people planned
> for induct came in.

Before a reply is shown, `assistant.py` and `claims.py` check that

- every number in it is one a tool returned, for that truck and under its own name;
- every cause in it, listed or told in the text, is one the data shows for that truck;
- it is in the language of the question.

A reply that fails goes back to the model once with the reason. If it fails again, a fixed answer
from the same data takes its place. The API returns the table each number came from. A refused
request gets a fixed sentence, not the model's words. The words are matched against wordings seen so
far, so a false claim put in a new way can get through ([security.md](security.md)).

The same fixed queries answer when there is no key, when a visitor is over the limit and when the
model cannot be reached. Questions and the simulated figures are sent to Google. To use a model, set
`GEMINI_API_KEY` and `SORTDESK_MODEL` in `.env`.

## The end-of-shift summary

"สรุปปลายกะ" (`GET /api/summary?as_of=...`) sums up the running shift, or the one that has just
ended: parcels in and out, the backlog in each stage, trucks that left more than 10 minutes late or
not at all with the causes the data shows, trucks that left full, and the moves the lead confirmed.
There is no model in it. When the data does not show a cause it says so. `tests/test_summary.py`
checks the numbers against the raw scans.

## The handover page

"ส่งกะ" (`/handover/`, from `GET /api/handover?as_of=...`) is one shift for the lead who takes over:
its figures beside the same shift a day earlier, every truck that left parcels behind or left late,
what waits on the floor, the next trucks that will miss parcels, who did not come in, what was
ordered, and a note. It goes back a week, prints on A4, copies as text and downloads as CSV.

## Signing in

With accounts, an order carries the name of whoever confirmed it, on the desk and on the handover
page, and the handover note reaches the next lead on any computer.

```bash
make account ARGS='somying --name "สมหญิง" --manager'
```

A manager names the hub and adds, closes or resets accounts under Settings. With
`SORTDESK_ACCESS=members` nothing is shown before signing in, and an order counts for everyone at
the hub. Without the tables of `db/init/03_accounts.sql` all of this is absent and the page works as
before. The online demo is open to anyone.
