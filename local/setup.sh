#!/usr/bin/env bash
# Start the loopback-only Compose stack and provision its first owner.
set -euo pipefail
cd "$(dirname "$0")"

source ../scripts/compose-setup.sh

# Never generate replacement credentials for an existing database, or
# silently create an empty database when switching Docker contexts.
volumes=$(docker volume ls --format '{{.Name}}')
if [[ ! -e .env.db && ! -e .env.backend ]]; then
  if grep -Fxq filestor-local-postgres <<< "$volumes"; then
    fail "Found a local database. Return to the original checkout or restore local/.env.db and local/.env.backend from backup."
  fi
  generate_credentials
  docker volume create filestor-local-postgres >/dev/null
else
  [[ -s .env.db && -s .env.backend ]] || fail "Restore both local/.env.db and local/.env.backend from backup."
  grep -Fxq filestor-local-postgres <<< "$volumes" || fail "Local database volume missing. Check your Docker context and backups."
  for key in POSTGRES_PASSWORD BETTER_AUTH_SECRET FILESTOR_DATA_KEY FILESTOR_SETUP_TOKEN; do
    grep -Eq "^${key}=.+" .env.backend || fail "Missing $key. Restore local/.env.backend from backup."
  done
fi

docker volume create filestor-local-cache >/dev/null
docker compose up --build -d --wait </dev/null

setup_owner

echo "Sign in at http://localhost:30000/login"
