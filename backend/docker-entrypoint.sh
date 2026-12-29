#!/bin/sh
set -eu

if [ -f /app/.env ]; then
  set -a
  . /app/.env
  set +a
fi

if [ -z "${POSTGRES_HOST:-}" ] || [ -z "${POSTGRES_USER:-}" ] || [ -z "${POSTGRES_PASSWORD:-}" ]; then
  echo "POSTGRES_HOST, POSTGRES_USER and POSTGRES_PASSWORD must be set for the backend container (POSTGRES_DB/POSTGRES_PORT default to filestor/5432). Use docker compose, or pass them with -e when running the image directly." >&2
  exit 1
fi

exec "$@"
