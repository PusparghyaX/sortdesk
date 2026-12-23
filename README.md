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

[![A 43-second demo with English captions. At 20:40 on 13 Dec the desk warns that the 21:00 truck to Uttaradit will likely miss its cut-off. The assistant says why: the sorter stopped for 35 minutes and 4 of 6 people are feeding the belt. The planner suggests moving two people, and the message is queued only after the shift lead presses confirm.](docs/images/demo.webp)](docs/images/demo.mp4)

Click it for the [full-size video](docs/images/demo.mp4) (43 seconds, no sound). The page is in Thai there and
has an English switch. It was recorded from this repo on the same simulated evening as the live demo; the
assistant's answer is the one `gemini-3.1-flash-lite` gave to that question in the evals. The page has since
been redesigned, shows full trucks and counts every truck of the next three hours, so it looks different now
([a current picture](docs/images/desk.jpg)) and some figures there are older.

The demo runs at the real Bangkok time: open it at 10:00 and it is 10:00 on the floor, with the trucks of the
next three hours. Two recorded weeks play over and over behind it ([why](docs/adr/0010-demo-runs-at-the-real-time.md)).
The same page on your machine opens on 13 Dec, the evening the 12.12 sale reaches the hub. The demo runs on free plans that sleep when nobody is using them, so the first load can take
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
- **Causes from evidence.** For a truck that will be late the desk names what holds up its parcels: a
  sorter stop, missing people, more parcels than planned, a late inbound truck or bad labels. On two weeks
  that were not used to set the limits, 162 of 202 causes it named were in the answer key, and it found
  126 of the 162 that mattered ([results](evals/results-causes.json)).
- **Trucks that will fill up.** Two thirds of the parcels that miss their truck were sorted in time: the
  truck was full. No faster sorting helps those, so the desk says how many will not fit and asks for an extra
  truck instead of more people. One to two hours before the cut-off it was right in 602 of 609 cases and had
  called 602 of the 632 trucks that did fill up ([results](evals/results-risk.json)).
- **A warning that is checked.** Over 26 days, a truck called late one to two hours before its cut-off
  left at least one parcel unsorted in 621 of 622 cases, and at least 20 in 571. It is careful rather than
  complete: it had called 571 of the 714 trucks that went on to leave 20 or more
  ([results](evals/results-risk.json)).
- **A staffing plan.** CP-SAT looks up to three hours ahead and picks the moves that make the fewest
  parcels miss their truck. Played back through the simulator over 12-14 Dec, 89.0% of parcels leave on
  time, against 87.7% with the earlier rule and 86.3% when nobody moves; two other draws of the same days
  give 80.9 / 78.9 / 80.5% and 89.6 / 88.4 / 85.4% ([results](evals/results-planner.json)).
- **Evals.** 36 questions, 10 of them prompt injections, three trials each on
  `gemini-3.1-flash-lite`: 34 passed in every trial, the 10 attacks included, with a p95
  latency of 5.2 s ([results](evals/results-gemini-3.1-flash-lite.json)). The other two ask how many
  parcels are in a queue on the whole floor, and in three of their six trials the model called that
  outside its data. No trial gave a wrong number. The checks sent three first replies back, two of them for
  naming a cause the data does not show, and each passed on the second try. The run used `make data-demo`.

Built with Python, PostgreSQL, dbt, LangGraph, Gemini, OR-Tools, FastAPI, Next.js and n8n, in Docker.

**Status:** the three jobs in [SPEC.md](SPEC.md) run end to end, from the simulator to a message in
LINE. The online LINE chat runs on a real LINE channel. The n8n part has been tested only
against a stand-in for LINE's API.
The [security checklist](docs/security.md) lists what is still open.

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

Then open http://localhost:8000, ask a question or press ย้ายคน, and confirm or cancel the drafted message.
The first run takes several minutes; each later run reloads the data.

```bash
make web         # build the page (web/, Next.js, Docker only)
make app         # start the page again on the data already loaded
make data        # all 28 days
make data-live   # the round-the-clock weeks of the online demo, in a database of their own
make app-live    # the page on those weeks, at the real time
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
                               interrupt: lead confirms -> app.outbox -> n8n -> LINE
```

| role | can |
| --- | --- |
| `agent_ro` | `select` on `kpi` only, 5 s per statement |
| `outbox_writer` | `select` and `insert` on `app.outbox`, and set `sent_at`; nothing else |
| `eval_ro` | read everything, including the answer key |

The staffing plan starts from the parcels and people at unloading, induct and manual sort, the trucks
that cut off in the next three hours and what is queued ahead of each, the volume forecast and the
state of the sorter. It works out the heads for each hour to the end of the shift (three hours at most)
that make the fewest parcels miss their truck, and says how many it expects with and without the
moves. Only the first hour's moves are put to the lead; the later hours are shown because they will
change. It assumes average speed and that everyone can do all three jobs, and it leaves out loading.
Why CP-SAT, and how it was tested: [ADR 9](docs/adr/0009-cp-sat-staffing-plan.md).

A confirmed move counts in the heads from the time it was asked about until that shift
ends (07:00, 15:00 or 23:00). A suggestion made before another move of the same shift
was confirmed can no longer be confirmed. Loading data again ends the effect of every
move; restart the app afterwards so that no older suggestion is still waiting. A database
created before confirmed moves existed needs one `make data-demo && make kpi`.

### Orders for one truck

A truck that will leave parcels behind can be opened on the board, or named in the chat, and given an
order: sort its parcels first, hold it for 10, 20 or 30 minutes, or ask for an extra truck. Each says how
many parcels miss the truck without it and with it, and the one that helps most comes first
(`GET /api/trucks/<id>/orders`). How many will miss counts the parcels in front of each one in line at the
pace of the last quarter of an hour (`tools.will_miss`). Sorting a truck first helps only what is already on the floor, and
while the sorter is down nothing is promised. The message waits for the lead like a staffing plan does.

The data is recorded, so nobody on the floor carries an order out. The page that gave it shows what it should
bring instead: `POST /api/outcome` replays the orders over the recorded floor (`outcome.py`), and what will miss
each truck, the queue and the pace change from then on. It is an estimate and nothing is written; the assistant's
answers and LINE go on reading the record, and the page says so under an answer.

## End-of-shift summary

The button "สรุปปลายกะ" (or `GET /api/summary?as_of=...`) summarises the shift running at
that time, or the one that has just ended when the time is its end (07:00, 15:00, 23:00):
parcels in, parcels out, backlog with the stage queues, trucks that left more than 10
minutes after the plan (or have not left) with the causes the data shows, trucks that left full with
sorted parcels still here, and the moves the lead confirmed, in Thai or English like the page. There is no model in it: the text is built from the numbers, which are read
from `kpi` with the same "as of" rule as the agent. Causes are the sorter's stopped or slow
minutes in the three hours before cut-off (five or more), parcels still waiting to be sorted or not arrived
at cut-off, and a truck packed so full that loading took longer. People fewer than the labour plan are
listed for the shift. When none applies it says
the data does not give a cause. `tests/test_summary.py` checks the numbers against the raw scans.

## Handover

The page "ส่งกะ" (`/handover/`, from `GET /api/handover?as_of=...`) is one shift for the lead who takes over:
its figures beside the same shift a day earlier, every truck that left parcels behind or left late, what waits
on the floor, the next trucks that will miss parcels, who did not come in, what was ordered, and a note that is
kept on that computer. Earlier shifts are a step back. It prints on A4, copies as text and downloads as a CSV
table with every truck. In the first hour of a shift it opens at the one that has just ended.

## Signing in

With accounts (`make account ARGS='somying --name "สมหญิง" --manager'`) an order carries the name of whoever
confirmed it, on the desk and on the handover page. A manager names the hub and adds, closes or resets accounts
under Settings; everyone changes their own password. The note on the handover page reaches the next lead on any
computer, and its writer sees when it has been read. The demo stays open to anyone. With
`SORTDESK_ACCESS=members` nothing is shown before signing in, and an order counts for everyone at the hub.
Without the tables of `db/init/03_accounts.sql` all of this is absent and the page works as before.

## A hub's own data

`make hub-files FOLDER=my-hub` writes nine small CSV files to start from: trucks out and in, parcels, scans,
staff, the plan, the hub's rates and stations, and optionally sorter stops and a forecast. `make hub-check`
names every mistake with its file and row and changes nothing; `make hub-load` fills a database of its own, all
of it or nothing. The page, the staffing plan and the handover then work on that hub.
[docs/your-data.md](docs/your-data.md) has the columns, and what this does not do: it loads files, it is not a
live feed. The simulated hub, written out as these files and loaded again, gives the same tables that dbt
builds (`tests/test_hubdata.py`).

## The agent

Put `GEMINI_API_KEY` and `SORTDESK_MODEL` in `.env` (see `.env.example`), then
`make app`. Without them, or when the model cannot be reached, the same questions are
answered by a fixed query. Questions and the simulated numbers are sent to Google.

The trucks due in the next three hours and the floor (queues, people) are read first and put in
the message, so a question takes one model call. The model can call `trucks` again for a
different number of hours, and `reply`. The time asked about is fixed by the server. Every number in a reply must be one a tool returned
for that truck, under its own name, and every cause told must be one the data shows; otherwise the reply
is sent back once and then replaced by the fixed answer. The API returns the table each number came from. A turned-down request shows a fixed sentence. The
model never words or sends an outgoing message.

The trucks reach the model most at risk first, using the same estimate as the truck list:
the parcels ahead of each truck divided by the sort pace over the last 15 minutes the sorter
was running. Trucks that will miss their cut-off at that pace, will fill up before everything is on, or
can't be estimated because the sorter is stopped come first, then the ones that only just make it,
earliest cut-off first in each group. The estimate is made once, in `tools.py`; the page, the assistant and
LINE all show that one. `tests/test_db.py` checks the order against the eval's answer key. The fixed answers, and the notes about the model or the
question limit, are in English when the question is in English and in Thai otherwise.

`make eval-risk` holds that estimate against what happened, every half hour from 1 to 26 Dec. A truck is
late in fact when at least 20 of the parcels already in the center then were still not sorted at its cut-off:

| before the cut-off | called late, and was | late, and was called |
| --- | --- | --- |
| 0 to 30 min | 357 of 442 | 357 of 371 |
| 30 to 60 min | 317 of 354 | 317 of 363 |
| 1 to 2 h | 571 of 622 | 571 of 714 |
| 2 to 3 h | 445 of 522 | 445 of 622 |

Counting a single parcel left behind, a late call is right 96 to 100% of the time. The estimate covers sorting only: it
says nothing about parcels that have not arrived or about loading.

### When a truck is full

A truck takes what is sorted for its destination, whichever truck was promised, so parcels that missed an
earlier one (9% of those that leave) take room from the next. `truck_space` in `tools.py` adds up what is
sorted and still here, and what the line will sort by the cut-off, fills the trucks before it first, and
compares the rest with what the truck holds. From 20 parcels that will not fit, the truck is called full.
The same `make eval-risk` run checks it against the sorted parcels that did not leave on it:

| before the cut-off | called full, and was | full, and was called | typical error, parcels |
| --- | --- | --- | --- |
| 0 to 30 min | 311 of 312 | 311 of 316 | 4 |
| 30 to 60 min | 307 of 310 | 307 of 316 | 6 |
| 1 to 2 h | 602 of 609 | 602 of 632 | 14 |
| 2 to 3 h | 572 of 581 | 572 of 632 | 75 |

The error is the median difference between the parcels it said would stay and those that did (408 for a
typical full truck). The figures are this good because the simulator loads trucks in one fixed order and
its routes have one size; a real hub would give less.

### Why a truck is late

For a truck that is late, tight or held by a stopped sorter, `causes.py` looks at its own unsorted
parcels: where they wait, since when, and what happened on the floor in that time. It names a cause
only when it holds up at least a tenth of them. The rules read `kpi` as of the time asked, like
everything else the agent sees, and the model may only name causes that are in the truck's data. A full
truck is a cause of its own, from the estimate above. With none, the answer says that the parcels are
waiting their turn.

`make eval-causes` compares the causes shown at each truck's cut-off with the simulator's answer key, for
the parcels that did miss the truck. The limits were set on 30 Nov to 13 Dec and scored on 14 to 27 Dec. (A
first version of the score also counted parcels that had left on an earlier truck; the limits did not change.)

| cause | named, and in the key | in the key, and found |
| --- | --- | --- |
| more parcels than planned | 68 of 68 | 68 of 95 |
| late inbound truck | 72 of 72 | 47 of 52 |
| people missing | 16 of 28 | 5 of 8 |
| sorter stopped | 6 of 28 | 6 of 6 |
| sorter slow | 0 of 6 | none in the key |
| truck cancelled | cannot be seen in `kpi` | 0 of 1 |

The stops and slowdowns that count as wrong did happen while those parcels waited; the key does not
hold them responsible, often because the line caught up again before the cut-off.

`tests/test_e2e.py` drives the page in Chromium through the 13 Dec 20:40 scene, from the
question to a confirmed move, and checks that nothing is queued before the lead confirms
and that a rejection leaves the outbox empty. It uses recorded model replies, never a
live model.

`make eval` asks the 36 questions in `evals/questions.json` (10 are prompt
injections) and compares the replies with values computed from the raw scans, written to
`evals/truth.csv` for checking by hand. The latest results per model are in `evals/results-<model>.json`. CI
never calls a model; it replays the replies recorded in `tests/recordings.json`.

Code and designs adapted from other projects are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## LINE

The same agent answers in LINE, and LINE gets a card when trucks start to run late, the messages the
lead confirms on the board and a report after each shift. On your machine n8n sits
between them: it checks that each request really comes from LINE, asks sortdesk, and sends
the answer back. The online demo does without n8n: sortdesk answers LINE itself, and
a schedule on GitHub asks it every 20 minutes whether there is news.

```
online:  LINE ── POST /api/line/webhook ──▶ sortdesk ──▶ agent
                    checks x-line-signature, then replies through LINE's API
         GitHub Actions, every 20 min ── POST /api/line/check ──▶ sortdesk
                    └── push ──▶ the chat in LINE_ALERT_TO, only when something is new

LINE ── webhook ──▶ n8n "sortdesk · LINE chat" ── POST /api/line/event ──▶ sortdesk ──▶ agent
                    checks x-line-signature                ◀── LINE messages
                    └── reply ──▶ LINE

n8n "sortdesk · LINE alerts", every 15 min ── GET /api/line/alerts ──▶ sortdesk
                    └── push ──▶ the chat in LINE_ALERT_TO

n8n "sortdesk · LINE confirmed messages", every minute ── GET /api/line/outbox ──▶ sortdesk
                    ├── push ──▶ the chat in LINE_ALERT_TO
                    └── POST /api/line/outbox/<id>/sent ──▶ sortdesk

n8n "sortdesk · LINE shift report", after 07:00, 15:00 and 23:00 ── GET /api/line/summary ──▶ sortdesk
                    └── push ──▶ the chat in LINE_ALERT_TO
```

- **Chat.** In a one-to-one chat every message is a question. In a group the bot answers only
  when someone mentions it or starts with `/`, so it stays out of the team's own talk. The
  answer comes as a card: the reply, what it was read from, and a button to the board. `วิธีใช้`
  (`help`) says how to ask, `ไอดี` (`id`) gives the chat's ID.
- **Menu.** Five buttons under the chat: trucks at risk, who to move, the queues, the shift so far
  and the board. They send words a person could also type, and the cards come from fixed queries and
  the planner, so they use none of the model's limits. The app sets the menu when it starts
  ([`line_menu.py`](app/sortdesk_app/line_menu.py)). The profile picture and the cover are in
  [`docs/brand/line`](docs/brand/line).
- **Alerts.** Each truck at most once a day, between 08:00 and 22:00 Bangkok time, at most six
  pushes a day and 25 minutes apart, five trucks per card. LINE's free plan in Thailand
  includes 300 pushed messages a month; replies don't count.
- **Alerts online.** [`line_push.py`](app/sortdesk_app/line_push.py) sends a card when trucks newly look
  late or full (with the cause and who to move), when the sorter has stopped for 5 minutes and when it runs
  again, and after each shift. At most six alerts and three reports a day, so one chat stays under 300 a
  month; alerts only between 08:00 and 22:00. What was sent is kept in `app.outbox`, so nothing is sent
  twice. The check can be up to 20 minutes behind, or more when GitHub is busy. It is off until
  `LINE_ALERT_TO` is set, and moves confirmed on the public board are never pushed.
- **Confirmed messages.** What the lead confirms on the board is pushed word for word within a
  minute, at most ten a day. n8n can only send rows of `app.outbox`. Each push carries the same retry
  key every time, so LINE drops a repeat if n8n stopped before marking the row as sent. A message
  not sent within 12 hours is dropped. `LINE_SEND_CONFIRMED=0` turns this off, which the public demo
  does because anyone can press confirm there.
- **Shift report.** The end-of-shift summary as one card after each change of shift.
  `LINE_SHIFT_REPORT=0` turns it off.
- **What it can't do.** LINE never approves a move: a draft that waits for the lead stays on the board.
- **Limits.** `/api/line/webhook` answers only LINE: it compares LINE's signature (HMAC-SHA256 of
  the raw body with the channel secret) before anything else and answers 401 to a request that
  doesn't match, as n8n does. The other `/api/line` endpoints answer only n8n, which sends
  `SORTDESK_BOT_TOKEN`. Questions from LINE share the page's model limits, counted per LINE user.
- **Clock.** LINE answers for the same moment as the page: the real time on the online demo, and the
  evening of 13 Dec at 20:40 on your machine unless `SORTDESK_CLOCK` is set.

The workflows are JSON in [`integrations/n8n/workflows`](integrations/n8n/workflows), loaded
into n8n when it starts. A workflow is loaded again only when its file changes, so the alerts
remember what they already sent. Edits made in the n8n editor are replaced when the file
changes; change the file instead.

### Setting up the LINE side

1. Create a LINE Official Account (free plan) at
   [LINE Official Account Manager](https://manager.line.biz/), then in its settings turn on
   the Messaging API and pick a provider. That creates the channel; the LINE Developers
   Console no longer creates one directly.
2. In the [LINE Developers Console](https://developers.line.biz/console/), open the channel,
   copy the **Channel secret** (Basic settings) and issue a **Channel
   access token (long-lived)** (Messaging API). They go in `.env` locally, or in the
   service's Environment on Render, never in the repository.
3. On the Messaging API tab, set the **Webhook URL** to `https://<n8n address>/webhook/line`, or
   online to `https://<sortdesk address>/api/line/webhook`,
   and press **Verify**. Turn on **Use webhook** and **Webhook redelivery** (a message that
   arrives while the free service is waking is then sent again).
4. In the LINE Official Account Manager, under response settings, turn off the auto-reply
   messages, write a greeting of your own (LINE sends it itself, so it comes even while a free
   server is waking up), and allow the account to join group chats if the team will use one.
5. Add the bot as a friend with the QR code on the Messaging API tab, or invite it to the
   group. Send `ไอดี` and put the answer in `LINE_ALERT_TO`. Without it the chat works and
   nothing is pushed.

### On this machine

Put the LINE values and a `SORTDESK_BOT_TOKEN` (`openssl rand -hex 32`) in `.env` (see
`.env.example`), then:

```bash
make line
```

It starts the app, n8n on http://localhost:5678 and a Cloudflare quick tunnel, then prints
the webhook URL for step 3. The tunnel gets a new address every time it starts, so paste it
again after a restart.

### Online

In the `sortdesk` service on Render, add `LINE_CHANNEL_SECRET` and `LINE_CHANNEL_ACCESS_TOKEN`
to its Environment. The webhook is then at `/api/line/webhook`; without the two keys it answers 404.
For the alerts, send the bot `ไอดี` and put the answer in `LINE_ALERT_TO`; take it away to stop them.
LINE's Verify button gives up after a few seconds, so open the demo first if it is asleep. The first
question after a quiet spell also waits about a minute for the service to wake.

There are no pushes online: no alerts, confirmed messages or shift reports. They need n8n, and
n8n needs more than the 512 MB of a free service. In a test container of that size it ran out of
memory about a minute after it started.

### The n8n editor

Nobody can take over the n8n editor by opening it first: the image sets the owner itself.
To sign in, set `SORTDESK_N8N_OWNER_EMAIL` and `SORTDESK_N8N_OWNER_PASSWORD`; without them the
owner gets a random password and only the workflows run.

The chat workflow started from the n8n template
[LINE Message API push message and reply](https://n8n.io/workflows/2733) by darrell_tw, which
wires a webhook to LINE's reply and push APIs with HTTP Request nodes. sortdesk added the
signature check, the typing indicator, the group rules, the busy reply, the alerts, the confirmed
messages and the shift report.

## Tables

| schema | what |
| --- | --- |
| `ref` | hubs, chutes, stations, staff, outbound routes |
| `ops` | inbound trucks, parcels, every scan, outbound trucks, sorter state, attendance, labour plan, volume forecast |
| `truth` | injected incidents and the parcels they made late (hidden from the agent) |
| `kpi` | dbt models that answer "as of" a time, the only thing the agent reads |
| `app` | messages the lead approved, and when each was sent |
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
