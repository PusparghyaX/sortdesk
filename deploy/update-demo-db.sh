#!/bin/sh
# Adds what newer dbt models have to a demo database copied before them, without copying the
# data again or changing the app's passwords: the indexes of kpi.parcel_progress, and where each
# truck goes and what it holds in kpi.truck. Run it with `make demo-update`.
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
for file in demo-indexes demo-capacity; do
  docker compose exec -T db psql "$direct" -v ON_ERROR_STOP=1 -q < "deploy/$file.sql"
done
echo "Done: the demo database has the indexes and the truck capacities."
