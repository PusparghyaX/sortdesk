# Everything runs in containers; the host only needs Docker.
RUN = docker compose run --rm dev
DEMO_DAYS ?= 14

.PHONY: build db data data-small data-demo kpi app demo down lint test check eval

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

kpi: db        ## build and test the dbt models in the kpi schema
	docker compose run --rm --workdir /work/dbt dev dbt build --profiles-dir .

app: db        ## the API and page on http://localhost:8000
	docker compose up app

demo: build data-demo kpi  ## everything from nothing, then leave the page running
	docker compose up -d app
	@echo "sortdesk (simulated data): http://localhost:8000"

down:          ## stop the containers, keep the data
	docker compose --profile tools down

lint:
	$(RUN) sh -c "ruff check . && mypy app"

test:
	$(RUN) pytest -q

eval: db       ## the 30 questions against the real model (needs .env; uses quota)
	docker compose run --rm eval python evals/run.py

check: lint test
