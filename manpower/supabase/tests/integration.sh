#!/usr/bin/env bash
# End-to-end: fresh database + migration + PostgREST, then the app's real save/load code (src/data/remote.integration.test.ts).
# Needs: DATABASE_URL (Postgres you can create databases on) and the postgrest binary on PATH (or POSTGREST=path).
set -euo pipefail
cd "$(dirname "$0")"
: "${DATABASE_URL:?Set DATABASE_URL}"
PGRST="${POSTGREST:-postgrest}"
DB="crewcast_it_$$"
SECRET="test-secret-that-is-at-least-32-characters-long"
psql "$DATABASE_URL" -qc "create database $DB" >/dev/null
URL="${DATABASE_URL%/*}/$DB"
cleanup() { [ -n "${PID:-}" ] && kill "$PID" 2>/dev/null; psql "$DATABASE_URL" -qc "drop database if exists $DB with (force)" >/dev/null; }
trap cleanup EXIT
psql "$URL" -q -v ON_ERROR_STOP=1 -f stub_auth.sql
psql "$URL" -q -v ON_ERROR_STOP=1 -f ../migrations/0001_init.sql
psql "$URL" -q -v ON_ERROR_STOP=1 >/dev/null <<SQL
do \$\$ begin if not exists (select 1 from pg_roles where rolname = 'authenticator') then create role authenticator login noinherit password 'authenticator-test'; end if; end \$\$;
grant anon, authenticated to authenticator;
insert into auth.users values ('00000000-0000-0000-0000-0000000000a1','alice@sparky.test'),('00000000-0000-0000-0000-0000000000c1','carl@sparky.test'),('00000000-0000-0000-0000-0000000000e1','mallory@other.test');
SQL
HOSTPORT="${DATABASE_URL#*@}"; HOSTPORT="${HOSTPORT%%/*}"
PGRST_DB_URI="postgres://authenticator:authenticator-test@$HOSTPORT/$DB" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon \
PGRST_JWT_SECRET="$SECRET" PGRST_SERVER_PORT=3999 PGRST_DB_POOL=5 "$PGRST" >/tmp/crewcast-postgrest.log 2>&1 &
PID=$!
for _ in $(seq 1 50); do curl -s localhost:3999 >/dev/null && break; sleep 0.2; done
cd ../..
PGRST_URL=http://localhost:3999 PGRST_JWT_SECRET="$SECRET" npx vitest run src/data/remote.integration.test.ts
