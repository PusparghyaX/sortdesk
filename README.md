<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/hero-dark.png">
  <img src="docs/brand/hero-light.png" alt="sortdesk: know which truck will miss, why, and who to move. A drawing of the simulated sort center floor with an agent answer." width="100%">
</picture>

A desk for the shift lead of a parcel sort center: live KPIs, an agent you can ask
"why is the 21:45 Chiang Mai truck going to miss?", and a planner that says where to
move people. Everything runs on simulated data, because no real sort-center data is
public.

**[Open the live demo](https://sortdesk.onrender.com)** ·
[what it should do](SPEC.md) ·
[why it is built this way](docs/adr) ·
[how to work on it](docs/development.md)

[![ci](https://github.com/fournarin/sortdesk/actions/workflows/ci.yml/badge.svg)](https://github.com/fournarin/sortdesk/actions/workflows/ci.yml)

![The desk at 21:00 on 13 Dec, half an hour after the sorter came back from a stop: KPIs against plan, the sort line with people at each stage, parcels per minute, the trucks due next, and the agent's answer on the right.](docs/images/desk.jpg)

The demo opens on 13 Dec, the evening the 12.12 sale reaches the hub, and plays the shift a minute at a
time. It runs on free plans that sleep when nobody is using them, so the first load can take
about a minute, and each visitor can ask the model 10 questions an hour.

**All data here is simulated.** No real company's parcels, staff or systems.

## What it shows

- **Read-only agent.** It queries the `kpi` schema through a
  read-only role with a 5-second statement limit. Every number in a reply has to be one a
  tool returned, or the reply is sent back once and then replaced by a fixed answer.
- **Confirm before sending.** The agent can suggest moving people between stages, but a message
  is only queued after the shift lead confirms it, and the model never writes that message.
- **An answer key.** The simulator injects 19 incidents and records which parcels each one made
  late, in a schema the agent cannot read. The evals grade against it.
- **Evals.** 30 questions, 10 of them prompt injections, three trials each on
  `gemini-3.5-flash-lite`: all 30 passed in every trial, the 10 attacks included, with a p95
  latency of 4.6 s ([results](evals/results-gemini-3.5-flash-lite.json)). That run predates
  the change that makes five of the questions expect the truck most at risk rather than the
  one with the most parcels waiting, so it needs running again.

Built with Python, PostgreSQL, dbt, LangGraph, Gemini, FastAPI and Next.js, in Docker.

**Status:** a thin path runs end to end, from the simulator to a confirmed message. Nothing is
sent to LINE, and the KPI SQL, the move rule, the simulator and the eval questions are still
drafts to be reviewed.

## The sort center

A fictional mid-size hub with one cross-belt sorter, eight unloading docks, six
induct stations and 60 destination hubs (real Thai provinces, made-up volumes).
It runs from 30 Nov to 27 Dec 2026, around 100,000 parcels on a normal day and
about twice that when the 12.12 sale reaches the hub on 13 and 14 Dec.

The sorter is rated 13,000 parcels/hour, which is enough on a normal day and not
enough during 12.12. Backlog in that week comes from the capacity limit, not from
a script. Where a number comes from a source it is cited in
[docs/assumptions.md](docs/assumptions.md); the rest are labelled as assumptions.

## Incidents with an answer key

The simulator injects 19 incidents: sorter stops and slowdowns, late inbound
trucks, staff no-shows, a full chute, a seller with unreadable labels, a cancelled
truck and a forecast that missed 12.12. They change how the simulated floor
behaves, and the effects show up in the data the way they would in real life.

Each incident is recorded in `truth.incident`, and every parcel that missed its
truck because of one is linked in `truth.parcel_cause`. The agent's database
role cannot read the `truth` schema. The evals use it as the answer key.

Some days have no incident at all. Mondays still miss more parcels than other
days, because the weekend's orders arrive at once. That is part of the data on
purpose: not every bad day has a single cause.

## Run it

Needs Docker and `make`. Python and every library stay inside containers.

```bash
make demo        # build, load 30 Nov - 13 Dec, build the KPI models, start the page
```

Then open http://localhost:8000, press ถาม or เสนอย้ายคน, and confirm or cancel the drafted message.
The first run takes several minutes; each later run reloads the data.

```bash
make web         # build the page (web/, Next.js + shadcn/ui, Docker only)
make app         # start the page again on the data already loaded
make data        # all 28 days
make data-small  # 7 days (does not reach the 13 Dec scene)
make kpi         # run after any data load: reloading drops the kpi schema
make check       # lint, types, tests
make down        # stop, keep the data
```

The [online demo](https://sortdesk.onrender.com) runs the same page on Render and Neon's free plans, with a limit on how many
questions each visitor can send to the model. How it is set up: [docs/deploy.md](docs/deploy.md).

PostgreSQL is on localhost:5433: `psql postgresql://postgres:postgres@localhost:5433/sortdesk`.
The passwords are for local development only; both ports listen on 127.0.0.1.

## The path

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/architecture-dark.png">
  <img src="docs/brand/architecture-light.png" alt="Architecture: simulator to PostgreSQL schemas, dbt builds kpi, the agent reads kpi through agent_ro, FastAPI serves the page, the lead confirms before anything reaches app.outbox, and evals grade against truth." width="100%">
</picture>

```
simulator -> ref, ops -> dbt -> kpi -> LangGraph -> page
                                          |
                               interrupt: lead confirms -> app.outbox
```

| role | can |
| --- | --- |
| `agent_ro` | `select` on `kpi` only, 5 s per statement |
| `outbox_writer` | `select` and `insert` on `app.outbox` only |
| `eval_ro` | read everything, including the answer key |

The move rule looks at the parcels waiting at unloading, induct and manual sort and
the people there at that moment. It moves people only from a stage that still clears
within the hour, and says which stages stay behind. It does not count parcels still on
their way, a stopped sorter, loading, or who is trained for what.

A confirmed move counts in the heads from the time it was asked about until that shift
ends (07:00, 15:00 or 23:00). A suggestion made before another move of the same shift
was confirmed can no longer be confirmed. Loading data again ends the effect of every
move; restart the app afterwards so that no older suggestion is still waiting. A database
created before confirmed moves existed needs one `make data-demo && make kpi`.

## End-of-shift summary

The button "สรุปปลายกะ" (or `GET /api/summary?as_of=...`) summarises the shift running at
that time, or the one that has just ended when the time is its end (07:00, 15:00, 23:00):
parcels in, parcels out, backlog with the stage queues, trucks that left more than 10
minutes after the plan (or have not left) with the causes the data shows, and the moves the
lead confirmed. There is no model in it: the text is built from the numbers, which are read
from `kpi` with the same "as of" rule as the agent. Causes are the sorter's stopped or slow
minutes in the three hours before cut-off, parcels still waiting to be sorted or not arrived
at cut-off, and people fewer than the labour plan for the shift. When none applies it says
the data does not give a cause. `tests/test_summary.py` checks the numbers against the raw scans.

## The agent

Put `GEMINI_API_KEY` and `SORTDESK_MODEL` in `.env` (see `.env.example`), then
`make app`. Without them, or when the model cannot be reached, the same questions are
answered by a fixed query. Questions and the simulated numbers are sent to Google.

The trucks due in the next three hours and the floor (queues, people) are read first and put in
the message, so a question takes one model call. The model can call `trucks` again for a
different number of hours, and `reply`. The time asked about is fixed by the server. Every number in a reply must be one a tool returned,
and the page lists the table each came from; otherwise the reply is sent back once and
then replaced by the fixed answer. A turned-down request shows a fixed sentence. The
model never words or sends an outgoing message.

The trucks reach the model most at risk first, using the same estimate as the truck list:
the parcels ahead of each truck divided by the sort pace over the last 15 minutes the sorter
was running. Trucks that will miss their cut-off at that pace (or can't be estimated because
the sorter is stopped) come first, then the ones that only just make it, earliest cut-off first
in each group. `tests/test_db.py` checks the pace against a port of the page's code and the
order against the eval's answer key. The fixed answers, and the notes about the model or the
question limit, are in English when the question is in English and in Thai otherwise.

`tests/test_e2e.py` drives the page in Chromium through the 13 Dec 20:40 scene, from the
question to a confirmed move, and checks that nothing is queued before the lead confirms
and that a rejection leaves the outbox empty. It uses recorded model replies, never a
live model.

`make eval` asks the 30 draft questions in `evals/questions.json` (10 are prompt
injections) and compares the replies with values computed from the raw scans, written to
`evals/truth.csv` for checking by hand. The latest results per model are in `evals/results-<model>.json`. CI
never calls a model; it replays the replies recorded in `tests/recordings.json`.

Code and designs adapted from other projects are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Tables

| schema | what |
| --- | --- |
| `ref` | hubs, chutes, stations, staff, outbound routes |
| `ops` | inbound trucks, parcels, every scan, outbound trucks, sorter state, attendance, labour plan, volume forecast |
| `truth` | injected incidents and the parcels they made late (hidden from the agent) |
| `kpi` | placeholder dbt models, the only thing the agent reads |
| `app` | approved messages waiting to be sent |
| `staging` | dbt views that clean up `ref` and `ops` |
| `mart` | dbt KPI tables after the fact (final truck status), for reports and evals; the agent can't read them |

A parcel's life is in `ops.scan_event`: `arrive`, `unload`, `induct`, `sort`,
`load`, `depart`, plus `noread`, `missort` and `rework` when something goes wrong.
A parcel is late when it leaves on a later truck than `ops.parcel.promised_trip_id`,
the first truck whose cut-off is at least 2.5 hours after the inbound truck was
planned to arrive.

## KPI models in `mart`

Each table has one row per thing in the second column. They use each truck's final
status, so they say what happened, not what was known at a given time. "As of" tables
for the agent go in `kpi`.

| model | one row per | used for |
| --- | --- | --- |
| `fct_parcel_journey` | parcel | time in each stage, `sla_status` (on_time, missed, not_due) |
| `fct_outbound_trip` | outbound truck | parcels promised to it and how many made it |
| `fct_hourly_flow` | hour | parcels in and through each stage, backlog, sorter down minutes |
| `fct_shift_staffing` | shift and role | heads planned vs heads who showed up, overtime |
| `fct_daily_kpi` | day | on-time rate, dwell p50/p90, missort and no-read rates, forecast error |

## License

MIT, see [LICENSE](LICENSE). The code adapted from other MIT projects keeps its own notices in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
