#!/bin/sh
# Adds the round-the-clock days (sim/sortdesk_sim/live.py) to the online demo as a database of their own,
# sortdesk_live, next to the one that is there. Nothing in the existing database is read or changed, and the
# app's roles keep their passwords. Run it with `make demo-live`, after `make data-live`.
#
# The data can also come from a file, so that a computer with little free space needs neither the simulation
# nor a local copy (about 32 MB instead of 2 GB): sh deploy/load-live-db.sh sortdesk_live.dump
# The file is made by: pg_dump -d sortdesk_live -n kpi -n app --no-owner --no-privileges \
#   --exclude-table-data=app.outbox -Fc -f sortdesk_live.dump
#
# The app uses it once SORTDESK_DATABASE=sortdesk_live is set (render.yaml); taking that line out goes back.
# It refuses to touch a sortdesk_live that already has trucks, unless SORTDESK_REPLACE=yes.
set -eu
file=${1:-}
if [ -n "$file" ]; then
  [ -s "$file" ] || { echo "No such file: $file" >&2; exit 1; }
  file=$(cd "$(dirname "$file")" && pwd)/$(basename "$file")
fi
cd "$(dirname "$0")/.."

name=sortdesk_live
url=${DEMO_DATABASE_URL:-}
if [ -z "$url" ] && [ -f .env ]; then
  url=$(grep -E '^DEMO_DATABASE_URL=' .env | tail -n 1 | cut -d= -f2- | sed -e "s/^[\"']//" -e "s/[\"']\$//")
fi
case "$url" in
  postgres://*@*/* | postgresql://*@*/*) ;;
  *) echo "Put DEMO_DATABASE_URL=postgresql://... in .env first (the connection string from Neon)." >&2; exit 1 ;;
esac

db="docker compose exec -T db"
dump() {
  if [ -n "$file" ]; then cat "$file"; else
    $db pg_dump -U postgres -d "$name" -n kpi -n app --no-owner --no-privileges --exclude-table-data=app.outbox -Fc
  fi
}
if [ -n "$file" ]; then
  # the rows of kpi.truck in the file: the lines between COPY and \.
  trucks=$($db pg_restore --data-only -n kpi -t truck -f - < "$file" | sed -n '/^COPY /,/^\\\.$/p' | sed '1d;$d' | wc -l | tr -d ' ')
else
  trucks=$($db psql -U postgres -d "$name" -Atq -c "select count(*) from kpi.truck" 2>/dev/null || true)
fi
if [ -z "$trucks" ] || [ "$trucks" = 0 ]; then
  echo "There is no KPI data in ${file:-the local $name database}. Run: make data-live" >&2
  exit 1
fi

# Neon's pooled address (with -pooler) is right for the app but not for a restore.
direct=$(printf '%s' "$url" | sed -E 's#-pooler\.#.#')
live=$(printf '%s' "$direct" | sed -E "s#^([^/]*//[^/]*/)[^?]*#\\1$name#")

if [ "$($db psql "$direct" -Atq -c "select 1 from pg_database where datname = '$name'")" != 1 ]; then
  $db psql "$direct" -v ON_ERROR_STOP=1 -q -c "create database $name"
fi
there=$($db psql "$live" -Atq -c "select count(*) from kpi.truck" 2>/dev/null || true)
if [ -n "$there" ] && [ "$there" != 0 ] && [ "${SORTDESK_REPLACE:-}" != yes ]; then
  echo "$name online already has $there trucks. Set SORTDESK_REPLACE=yes to replace them." >&2
  exit 1
fi

echo "Copying $trucks trucks and their parcels to $name (some minutes)..."
dump | $db pg_restore -d "$live" --no-owner --no-privileges --clean --if-exists --single-transaction
$db psql "$live" -v ON_ERROR_STOP=1 -q < deploy/grants.sql
$db psql "$live" -v ON_ERROR_STOP=1 -q -c "analyze"

copied=$($db psql "$live" -Atq -c "select count(*) from kpi.truck")
if [ "$copied" != "$trucks" ]; then
  echo "The copy has $copied trucks instead of $trucks. Run it again with SORTDESK_REPLACE=yes." >&2
  exit 1
fi
echo "Done: $copied trucks in $name. The other database was not touched."
