# The online demo

The demo is the same page and API as `make app`, with simulated data, on two free plans
that need no card:

| part | where | free plan |
| --- | --- | --- |
| page and API | Render web service, Singapore, from `render.yaml` and `deploy/Dockerfile` | 512 MB, sleeps after 15 idle minutes, about a minute to wake |
| database | Neon, Singapore | 1 GB per project, sleeps after 5 idle minutes |
| model | Gemini, the key you already use | the free quota of that key |
| LINE chat (optional) | the same Render service, at `/api/line/webhook` | LINE's free plan, 300 pushed messages a month; replies are not counted |

Hugging Face Spaces was considered first, but users on its forum report that since July 2026
new free accounts can host only static Spaces. Fly, Railway and Cloud Run want a card.

## What is online and what is not

Only the `kpi` and `app` schemas are copied, about 200 MB for the benchmark days and 320 MB for the
round-the-clock days the demo plays: they are all the app's roles can
read. The raw scans, the answer key (`truth`) and the dbt marts stay on your machine, and
there is no `eval_ro` role online. The two roles get long random passwords instead of the
local ones, keep their 5 s limit, and `agent_ro` stays read-only.

Visitors share one Gemini key, so the demo sets four limits (in `render.yaml`):

- `SORTDESK_MODEL_ASKS_PER_HOUR=10`: questions one visitor (by IP) may send to the model in an hour
- `SORTDESK_MODEL_ASKS_PER_DAY=300`: questions all visitors may send in a Bangkok day
- `SORTDESK_REQUESTS_PER_MINUTE=240`: API requests one visitor may make in a minute; more get a 429
- `SORTDESK_OUTBOX_KEEP_MINUTES=30`: a confirmed message, and the move in it, is removed after
  30 minutes, so one visitor's moves do not stay on the floor for the next

A visitor is an IP address, read from the header `SORTDESK_CLIENT_IP_HEADER` names. The image sets
`CF-Connecting-IP`, which Cloudflare writes in front of Render. The first entry of `X-Forwarded-For` would be
whatever the visitor sent. If the header is missing, everyone counts as one visitor and the log says so.

Over a model limit the question is still answered, from the fixed query, with a note that says
why. The counts are kept in memory, so they start again when the service wakes; Gemini's
own daily quota is the last limit, and the app falls back the same way when it runs out. For either daily limit
the note says when the AI is back: after midnight in Bangkok for the demo's own, after midnight Pacific time for Gemini's.
Approved messages stay in the outbox table and are never sent, because anyone can press
confirm on the demo. The LINE bot online replies to people who write to it, and sends
alerts to one chat once `LINE_ALERT_TO` is set; its setup is
in [line.md](line.md).

The app looks for LINE news itself, every 20 minutes from 07:00 to midnight, but only while it is
awake. To get the alerts on the free plan, let an uptime monitor open `/api/health` every 10 minutes in
those hours. That is about 530 of the 750 free hours a month, and the health check asks the database at
most once an hour, so the monitor does not keep Neon awake. GitHub's own schedule is not enough: in a trial it
started one run in almost six hours, and Render answered that one 429.

## Setting it up

1. **Neon.** Sign up, create a project in AWS Asia Pacific (Singapore) with Postgres 17, and
   copy the connection string. Put it in `.env`:

   ```
   DEMO_DATABASE_URL=postgresql://...neon.tech/neondb?sslmode=require&channel_binding=require
   ```

2. **Data.** With the 14-day data loaded locally (`make data-demo kpi`):

   ```bash
   make demo-db
   ```

   It copies the two schemas, sets the roles up with `deploy/setup-roles.sql`, checks the
   truck count on both sides and writes `AGENT_DSN` and `OUTBOX_DSN` for those roles to
   `deploy/render.env` (git-ignored). Running it again replaces the data and the passwords,
   so paste the new lines into Render afterwards. A database copied before the
   `parcel_progress` indexes or the truck capacities existed gets them with `make demo-update`,
   which keeps the data and the passwords. The two files it runs, `deploy/demo-indexes.sql` and
   `deploy/demo-capacity.sql`, can also be pasted into Neon's SQL editor. Until the capacities
   are there the app works as before, only without calling a truck full.

   Then add the days the demo plays, as a second database `sortdesk_live` in the same project:

   ```bash
   make data-live demo-live
   ```

   `make data-live` needs about 3 GB of free disk. `deploy/load-live-db.sh` also takes the finished data as a
   32 MB file made on another computer; the command is at the top of the script.

   The first database and the roles' passwords are not touched, so Render needs no new values: the app
   connects with the same `AGENT_DSN` and `OUTBOX_DSN` and `SORTDESK_DATABASE` in `render.yaml` names the
   database. Run this before the `render.yaml` that names it is on `main`.

3. **Render.** Sign up with GitHub, then New > Blueprint, pick this repository and apply
   `render.yaml`. It asks for three values: `GEMINI_API_KEY`, and the two lines from
   `deploy/render.env`. The service is built from `deploy/Dockerfile` and deploys again on
   every push to `main`.

4. Open the service's address and check that `/api/clock` shows the time it is in Bangkok.

## Signing in

The demo is open: anyone looks and orders without an account, and nothing about that changes when there are
accounts. To let people sign in, so that an order carries their name:

```bash
make demo-accounts
make demo-account ARGS='somying --name "สมหญิง" --manager'
```

The first adds three tables and two columns to the `app` schema of `sortdesk_live` and touches nothing that is
there. The second asks for a password; a manager adds everyone else on the page, under Settings. Until the
tables exist the page offers no signing in. Copying the data again with `SORTDESK_REPLACE=yes` drops the accounts.

A hub that uses sortdesk for real sets `SORTDESK_ACCESS=members`: the API then answers only someone who is
signed in, and an order counts for everyone at the hub instead of only on the page that gave it. Take
`SORTDESK_OUTBOX_KEEP_MINUTES` out there too, or the orders are forgotten after half an hour.

## The clock

`SORTDESK_CLOCK` in `render.yaml` holds the two recorded weeks that play at the real time, over and over
([ADR 10](adr/0010-demo-runs-at-the-real-time.md)). To go back to the evening of 13 Dec, remove
`SORTDESK_CLOCK` and `SORTDESK_DATABASE` there; no data has to be copied.

## Running the demo image locally

```bash
docker build -f deploy/Dockerfile -t sortdesk-demo .
docker run --rm -p 127.0.0.1:10000:10000 --env-file deploy/render.env \
  -e SORTDESK_MODEL_ASKS_PER_HOUR=2 sortdesk-demo
```
