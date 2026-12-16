#!/bin/sh
# Adds the parcel_progress indexes to a demo database copied before dbt built them, without
# copying the data again or changing the app's passwords. Run it with `make demo-indexes`.
set -eu
cd "$(dirname "$0")/.."

url=${DEMO_DATABASE_URL:-}
if [ -z "$url" ] && [ -f .env ]; then
  url=$(grep -E '^DEMO_DATABASE_URL=' .env | tail -n 1 | cut -d= -f2- | sed -e "s/^[\"']//" -e "s/[\"']\$//")
fi
case "$url" in
  postgres://*@* | postgresql://*@*) ;;
  *) echo "Put DEMO_DATABASE_URL=postgresql://... in .env first (the connection string from Neon)." >&2; exit 1 ;;
esac

direct=$(printf '%s' "$url" | sed -E 's#-pooler\.#.#')
docker compose exec -T db psql "$direct" -v ON_ERROR_STOP=1 -q < deploy/demo-indexes.sql
echo "Done: kpi.parcel_progress in the demo database has its indexes."
