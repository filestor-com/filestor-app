#!/usr/bin/env bash
# Back up the running production database and the configuration needed to use it.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
backup=$(mktemp -d "$HOME/filestor-backup-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX")
cp .env .env.db .env.backend "$backup/"
if [[ -f .env.mail ]]; then cp .env.mail "$backup/"; fi
git rev-parse HEAD > "$backup/revision"
docker compose exec -T db pg_dump -U filestor_admin -d filestor --no-owner --no-privileges --no-comments > "$backup/database.sql.partial"
test -s "$backup/database.sql.partial"
mv "$backup/database.sql.partial" "$backup/database.sql"
echo "Database and settings saved in $backup"
echo "Store this directory privately off the server. Back up files and object storage separately."
