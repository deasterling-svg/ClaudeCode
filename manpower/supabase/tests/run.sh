#!/usr/bin/env bash
# Runs the migration and access-rule tests against a throwaway database.
# Usage: DATABASE_URL=postgres://user:pass@host:5432/postgres supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")"
: "${DATABASE_URL:?Set DATABASE_URL to a Postgres server you can create databases on}"
DB="crewcast_test_$$"
psql "$DATABASE_URL" -qc "create database $DB" >/dev/null
trap 'psql "$DATABASE_URL" -qc "drop database if exists $DB with (force)" >/dev/null' EXIT
URL="${DATABASE_URL%/*}/$DB"
psql "$URL" -q -v ON_ERROR_STOP=1 -f stub_auth.sql
psql "$URL" -q -v ON_ERROR_STOP=1 -f ../migrations/0001_init.sql
psql "$URL" -q -o /dev/null -v ON_ERROR_STOP=1 -f rls_test.sql 2>&1 | sed -E "s/^psql:[^ ]+ (NOTICE|ERROR): +//"
