# Development notes

What to build and why: SPEC.md. Tech choices: docs/adr/.

## Commands

- `make demo`: everything from nothing, page on http://localhost:8000
- `make data-demo` (to 13 Dec), `make data` (28 days): load data, then `make kpi`
- `make data-small`: 7 days, a quick look that does not reach the 13 Dec scene
- `make data-live`, then `make app-live`: the round-the-clock weeks of the online demo, in a database of their own, at the real time
- `make app`: the page again on the data already loaded; `make down` stops everything and keeps the data
- `make kpi` builds every dbt model: `staging`, `mart` and `kpi`
- `make web` builds the page (`web/`, Next.js with the Tremor dashboard template, exported to `web/out` and served by the API); `make web-check` type checks and lints it. Node and npm run only in the `web` Docker service. Add a package: `docker compose run --rm web npm install <name>`, then commit `web/package-lock.json`.
- `make check`: web type check and lint, ruff, mypy, then the page build and pytest. Run it before every commit.
- `tests/test_e2e.py` needs Chromium: it is in the dev image, and CI installs it. Locally it skips when the database is missing and when the 13 Dec evening shift already has a confirmed move.
- `make demo-db`: copy the KPI data to the online demo's database, see docs/deploy.md
- `make eval`: the job 1 questions against the real model, on `make data-demo`. `evals/run.py --record` refreshes the replies CI replays.
- `make eval-causes`: the causes the desk names against the simulator's answer key (28 days loaded, no model).
- `make eval-risk`: the trucks the desk calls late against what happened (28 days loaded, no model, about a minute).
- `make eval-planner`: the staffing plan played back through the simulator, next to the earlier rule and to no moves (several minutes, no database, no model).
- One test: `docker compose run --rm dev pytest tests/test_app.py -q -k <name>`
- Add a package: `docker compose run --rm --no-deps dev uv add <name>`, then `make build`

## Conventions

- Never install dependencies on the host. No `uv run`, `uv sync` or pip outside a container (CI is the exception).
- Python 3.11+, uv inside the container, never pip.
- `sim/` is the simulator, `dbt/` the KPI models, `app/` the API and agent, `web/` the page, `tests/` all tests.
- The agent reads as `agent_ro` (the `kpi` schema only). Approved messages are written as `outbox_writer`. Never give the app the admin DSN.
- Anything that sends goes behind the LangGraph interrupt in `app/sortdesk_app/agent.py`.
- Every agent tool takes an `as_of` time and reads nothing after it.
- Data is simulated: say so wherever it is shown or sent.
- User-facing text is Thai. Code, comments and commit messages are English.
- Work on a branch and open a pull request: a merge to main deploys the online demo.

## Gotchas

- Times are `timestamptz`, shown in Asia/Bangkok. A datetime without a zone sent to the API is read as Bangkok time.
- `ops.outbound_trip.status` is the final status. Keep it out of `kpi`, which answers "as of" a time.
- Reloading data drops `kpi`; run `make kpi` afterwards.
- The same seed with a different `--days` gives different numbers for the same moment, so compare loads of equal length.
- `db/init/` runs on a new database volume and again on every data load, so keep it idempotent.
- Docker publishes PostgreSQL on 5433, not 5432: `psql postgresql://postgres:postgres@localhost:5433/sortdesk`. The passwords are for local use only, and both ports listen on 127.0.0.1.
- Tests marked `db` skip themselves when the database or `kpi` tables are missing, so a green run can leave them out. Look for skips.
- Paused approvals are held in memory, the newest 300; restarting the app (or editing `app/`) forgets them.
- Loading data again ends the effect of every confirmed move. Restart the app afterwards, so that no older suggestion is still waiting.
- A database made before confirmed moves existed needs one `make data-demo && make kpi`.
- Keep secrets in `.env` (git-ignored). Put every new setting in `.env.example` too.
