#!/usr/bin/env bash
# First-boot bootstrap for the Filestor database.
#
# The postgres image runs every script in /docker-entrypoint-initdb.d once,
# on the FIRST start of an empty data volume, as POSTGRES_USER (the cluster
# superuser) against POSTGRES_DB. db/docker-compose.yaml mounts this
# directory read-only; it is deliberately NOT baked into db/Dockerfile.postgres,
# whose image the API-token protocol launcher requires to carry no init hooks.
#
# It does the only things that need the superuser, then hands the database to
# a least-privilege role that the backend connects (and migrates) as:
#   1. CREATE EXTENSION pg_textsearch: the extension isn't marked trusted, so
#      only a superuser can create it. Migration 0016's
#      `CREATE EXTENSION IF NOT EXISTS` is then a no-op for the app role.
#   2. CREATE ROLE <POSTGRES_APP_USER>: LOGIN, and nothing else: no SUPERUSER,
#      CREATEDB, CREATEROLE, REPLICATION or BYPASSRLS.
#   3. The app role owns POSTGRES_DB. With Postgres 15+ the `public` schema is
#      owned by pg_database_owner, so the owner can run every migration and
#      owns every table it creates, and nothing outside this database.
#   4. PUBLIC loses CONNECT on the `postgres` and `template1` databases. The
#      cluster is meant to hold only Filestor; a database added later grants
#      CONNECT to PUBLIC by default, so revoke it there too
#      (REVOKE CONNECT, TEMPORARY ON DATABASE <name> FROM PUBLIC).
#
# `--check` only validates the environment and exits. db/filestor-entrypoint.sh
# runs it before the image's entrypoint whenever the data directory is
# uninitialized, so bad credentials stop the container BEFORE initdb writes a
# data directory. Init scripts never run again for an initialized directory,
# so a refusal here at init time would leave a database with no app role.
set -euo pipefail

refuse() { echo "filestor initdb: $*" >&2; exit 1; }

[[ -n "${POSTGRES_APP_USER:-}" ]] || refuse "POSTGRES_APP_USER must be set in db/.env (e.g. filestor_app)"
[[ -n "${POSTGRES_APP_PASSWORD:-}" ]] || refuse "POSTGRES_APP_PASSWORD must be set in db/.env (generate it: openssl rand -hex 24)"
[[ -n "${POSTGRES_PASSWORD:-}" ]] || refuse "POSTGRES_PASSWORD must be set in db/.env (generate it: openssl rand -hex 24)"
[[ "$POSTGRES_APP_USER" =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || refuse "POSTGRES_APP_USER must be a lowercase identifier ([a-z_][a-z0-9_]*)"
[[ "$POSTGRES_APP_USER" != pg_* ]] || refuse "POSTGRES_APP_USER must not start with pg_ (reserved for Postgres's predefined roles)"
[[ "$POSTGRES_APP_USER" != "${POSTGRES_USER:-postgres}" ]] || refuse "POSTGRES_APP_USER must differ from POSTGRES_USER (the superuser)"
[[ "$POSTGRES_APP_PASSWORD" != "$POSTGRES_PASSWORD" ]] || refuse "POSTGRES_APP_PASSWORD must differ from POSTGRES_PASSWORD"

# Known public values (the repository's old examples and docs, stock Postgres
# defaults): the same list a production backend refuses in
# backend/src/db/connection-config.ts. The backend never sees the superuser's
# password, so this is the only place that can refuse a placeholder one.
placeholder() {
  local value
  value=$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')
  case "$value" in
    change-me|changeme|change_me|"<password>"|"<app-role password>"|password|postgres|filestor|filestor_admin|filestor_app) return 0 ;;
    *) return 1 ;;
  esac
}
! placeholder "$POSTGRES_PASSWORD" || refuse "POSTGRES_PASSWORD is a known placeholder; generate it (openssl rand -hex 24)"
! placeholder "$POSTGRES_APP_PASSWORD" || refuse "POSTGRES_APP_PASSWORD is a known placeholder; generate it (openssl rand -hex 24)"

[[ "${1:-}" != "--check" ]] || exit 0

# The password is read with \getenv, never passed on a command line, so it
# doesn't show up in the process list during init.
psql -v ON_ERROR_STOP=1 --no-psqlrc --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv app_user POSTGRES_APP_USER
\getenv app_password POSTGRES_APP_PASSWORD
\getenv app_database POSTGRES_DB
CREATE EXTENSION IF NOT EXISTS pg_textsearch;
CREATE ROLE :"app_user" LOGIN PASSWORD :'app_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER DATABASE :"app_database" OWNER TO :"app_user";
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT ON DATABASE template1 FROM PUBLIC;
SQL
