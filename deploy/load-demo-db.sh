#!/bin/sh
# Copies what the app reads (the kpi and app schemas, about 200 MB) from the local database
# into the demo database, gives the app's two roles new passwords there, and writes their
# connection strings to deploy/render.env for Render. Run it with `make demo-db`, after
# `make data-demo kpi`. Everything runs in the db container, so the host needs no psql.
#
# The demo database is the one named by DEMO_DATABASE_URL in .env (Neon's connection string).
# The raw scans, the answer key and the dbt marts stay local: the app's role never reads them.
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

db="docker compose exec -T db"
local_db="psql -U postgres -d sortdesk -v ON_ERROR_STOP=1 -Atq"

trucks=$($db $local_db -c "select count(*) from kpi.truck" 2>/dev/null || true)
if [ -z "$trucks" ] || [ "$trucks" = 0 ]; then
  echo "The local database has no KPI data yet. Run: make data-demo kpi" >&2
  exit 1
fi

# Neon's pooled address (with -pooler) is right for the app but not for a restore.
direct=$(printf '%s' "$url" | sed -E 's#-pooler\.#.#')

echo "Copying the kpi and app schemas ($trucks trucks) to the demo database..."
$db pg_dump -U postgres -d sortdesk -n kpi -n app --no-owner --no-privileges \
  --exclude-table-data=app.outbox -Fc |
  $db pg_restore -d "$direct" --no-owner --no-privileges --clean --if-exists --single-transaction

password() { $db sh -c 'head -c 24 /dev/urandom | od -An -tx1 | tr -d " \n"'; }
agent_pw=$(password)
outbox_pw=$(password)

$db psql "$direct" -v ON_ERROR_STOP=1 -q -v agent_pw="$agent_pw" -v outbox_pw="$outbox_pw" \
  < deploy/setup-roles.sql
$db psql "$direct" -v ON_ERROR_STOP=1 -q < deploy/grants.sql

copied=$($db psql "$direct" -Atq -c "select count(*) from kpi.truck")
if [ "$copied" != "$trucks" ]; then
  echo "The copy has $copied trucks, the local database $trucks. Run make demo-db again." >&2
  exit 1
fi

as_role() { printf '%s' "$url" | sed -E "s#^(postgres(ql)?://)[^@/]*@#\\1$1:$2@#"; }
umask 077
{
  echo "AGENT_DSN=$(as_role agent_ro "$agent_pw")"
  echo "OUTBOX_DSN=$(as_role outbox_writer "$outbox_pw")"
} > deploy/render.env

echo "Done: $copied trucks in the demo database."
echo "The two connection strings are in deploy/render.env (git-ignored)."
echo "Paste them into Render: the sortdesk service > Environment > Add from .env, then save."
