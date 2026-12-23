#!/bin/sh
# Lets people sign in on the online demo: adds the tables of db/init/03_accounts.sql to its database. It only
# adds; the data, the roles and their passwords stay as they are. Run it with `make demo-accounts`, then make
# the first account with `make demo-account ARGS='USERNAME --name "NAME" --manager'`.
set -eu
cd "$(dirname "$0")/.."

name=${SORTDESK_DATABASE:-sortdesk_live}
url=${DEMO_DATABASE_URL:-}
if [ -z "$url" ] && [ -f .env ]; then
  url=$(grep -E '^DEMO_DATABASE_URL=' .env | tail -n 1 | cut -d= -f2- | sed -e "s/^[\"']//" -e "s/[\"']\$//")
fi
case "$url" in
  postgres://*@*/* | postgresql://*@*/*) ;;
  *) echo "Put DEMO_DATABASE_URL=postgresql://... in .env first (the connection string from Neon)." >&2; exit 1 ;;
esac

there=$(printf '%s' "$url" | sed -E 's#-pooler\.#.#' | sed -E "s#^([^/]*//[^/]*/)[^?]*#\\1$name#")
docker compose exec -T db psql "$there" -v ON_ERROR_STOP=1 -q --single-transaction < db/init/03_accounts.sql
echo "Done: $name can hold accounts. The page offers signing in within a minute."
