# Everything runs in containers; the host only needs Docker.
RUN = docker compose run --rm dev
DEMO_DAYS ?= 14
LIVE_DB = sortdesk_live
HUB_DB ?= sortdesk_hub
HUB = docker compose run --rm -v $(abspath $(FOLDER)):/hub -e SORTDESK_DSN=postgresql://postgres:postgres@db:5432/$(HUB_DB) dev python -m sortdesk_app.hubdata
LIVE_CLOCK = 2026-11-04T07:00/2026-11-18T07:00

WEB = docker compose run --rm web

.PHONY: web web-check build db data data-small data-demo data-live kpi app app-live demo demo-db demo-live hub-files hub-check hub-load demo-update demo-accounts demo-account account down lint test check eval eval-causes eval-risk eval-planner

build:         ## the image with all Python dependencies
	docker compose build dev

db:            ## start PostgreSQL (localhost:5433)
	docker compose up -d --wait db

data: db       ## simulate 28 days and load them
	$(RUN) python -m sortdesk_sim --days 28

data-small: db ## 7 days, for a quick look (does not reach 13 Dec)
	$(RUN) python -m sortdesk_sim --days 7

data-demo: db  ## up to the demo scene on 13 Dec
	$(RUN) python -m sortdesk_sim --days $(DEMO_DAYS)

data-live: db  ## the round-the-clock days the online demo plays, in a database of their own
	docker compose exec -T db sh -c "psql -U postgres -Atc \"select 1 from pg_database where datname = '$(LIVE_DB)'\" | grep -q 1 || createdb -U postgres $(LIVE_DB)"
	cat db/init/*.sql | docker compose exec -T db psql -U postgres -d $(LIVE_DB) -v ON_ERROR_STOP=1 -q
	docker compose run --rm -e SORTDESK_DSN=postgresql://postgres:postgres@db:5432/$(LIVE_DB) dev python -m sortdesk_sim --live
	docker compose run --rm -e PGDATABASE=$(LIVE_DB) --workdir /work/dbt dev dbt build --profiles-dir .

kpi: db        ## build and test the dbt models in the kpi schema
	docker compose run --rm --workdir /work/dbt dev dbt build --profiles-dir .

web:           ## build the page (Next.js, exported to web/out)
	$(WEB) sh -c "[ -d node_modules ] || npm ci; npm run build"

web-check:     ## type check and lint the page
	$(WEB) sh -c "[ -d node_modules ] || npm ci; npx tsc --noEmit && npx eslint ."

app: db web    ## the API and page on http://localhost:8000
	docker compose up app

app-live: db web  ## the page at the real time, on the data of make data-live
	SORTDESK_CLOCK=$(LIVE_CLOCK) SORTDESK_DATABASE=$(LIVE_DB) docker compose up app

demo: build data-demo kpi web  ## everything from nothing, then leave the page running
	docker compose up -d app
	@echo "sortdesk (simulated data): http://localhost:8000"

demo-db: db    ## copy the KPI data to the online demo's database (docs/deploy.md)
	sh deploy/load-demo-db.sh

demo-live: db  ## add the round-the-clock days to the online demo, beside what is there
	sh deploy/load-live-db.sh

hub-files:     ## a tiny set of files to start from: make hub-files FOLDER=my-hub (docs/your-data.md)
	mkdir -p $(FOLDER)
	$(HUB) template /hub

hub-check hub-load: db  ## check a hub's own files, or load them into a database of their own: make hub-load FOLDER=my-hub
	docker compose exec -T db sh -c "psql -U postgres -Atc \"select 1 from pg_database where datname = '$(HUB_DB)'\" | grep -q 1 || createdb -U postgres $(HUB_DB)"
	docker compose exec -T db psql -U postgres -d $(HUB_DB) -Atc "select to_regclass('app.outbox')" | grep -q . || \
	  cat db/init/*.sql | docker compose exec -T db psql -U postgres -d $(HUB_DB) -v ON_ERROR_STOP=1 -q
	$(HUB) $(@:hub-%=%) /hub

account: db    ## someone who may sign in here: make account ARGS='somchai --name "สมชาย" --manager'
	cat db/init/03_accounts.sql | docker compose exec -T db psql -U postgres -d $(or $(SORTDESK_DATABASE),sortdesk) -v ON_ERROR_STOP=1 -q
	docker compose run --rm -e SORTDESK_DATABASE dev python -m sortdesk_app.accounts add $(ARGS)

demo-accounts: db  ## let people sign in on the online demo (adds three tables, docs/deploy.md)
	sh deploy/add-accounts.sh

demo-account:  ## the same as account, for the online demo, with OUTBOX_DSN from deploy/render.env
	docker compose run --rm --env-from-file deploy/render.env -e SORTDESK_DATABASE=$(LIVE_DB) dev python -m sortdesk_app.accounts add $(ARGS)

demo-update: db  ## add newer indexes and columns to a demo database without copying it again
	sh deploy/update-demo-db.sh

line: db web   ## the app, n8n and a tunnel for LINE (needs the LINE values in .env)
	docker compose exec -T db psql -U postgres -d sortdesk -v ON_ERROR_STOP=1 -q < db/init/02_roles.sql
	docker compose --profile line up -d --build app n8n tunnel
	@sh integrations/n8n/tunnel-url.sh

down:          ## stop the containers, keep the data
	docker compose --profile tools --profile line down

lint: web-check
	$(RUN) sh -c "ruff check . && mypy app"

test: web
	$(RUN) pytest -q

eval: db       ## the 39 questions against the real model (on make data-demo; needs .env, uses quota)
	docker compose run --rm eval python evals/run.py

eval-causes: db ## the causes the desk names against the answer key (all 28 days, no model)
	docker compose run --rm eval python evals/causes.py

eval-risk: db  ## the trucks the desk calls late against what happened (all 28 days, no model)
	docker compose run --rm eval python evals/risk.py

eval-planner:  ## the staffing plan against the old rule and no moves, in the simulator (minutes, no model)
	$(RUN) python evals/planner.py

check: lint test
