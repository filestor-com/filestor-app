#!/usr/bin/env bash
#
# Quick pg_dump of the filestor database into ./backups/. Run this before
# any migration or risky `bun run dev:backend` session if you want a
# rollback target. The dump is role-neutral (no owners, grants or comments),
# so restore it AS THE APP ROLE, which then owns everything it restores,
# into a freshly initialized stack (db/initdb created the app role, the
# extension and the empty database):
#
#     docker exec -i postgres-filestor \
#       psql -U filestor_app -d filestor < backups/filestor-<timestamp>.sql
#
#
# A dump is the whole database (auth sessions, tenant data, encrypted
# customer secrets), so it is owner-only whatever the caller's umask:
# backups/ is 0700 and every dump is 0600
set -euo pipefail

# Everything this script creates is owner-only from the moment it exists.
umask 077

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE="$SCRIPT_DIR/.env"

# Pull the DB name + superuser from db/.env — the creds the postgres-filestor
# container was actually initialized with — so the dump uses a role that
# exists in the container. Override with DB= / PGUSER= env vars.
env_val() { { [ -f "$ENV_FILE" ] && grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2-; } || true; }

# Octal permission bits of a path (GNU stat, then BSD/macOS stat).
mode_of() { stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1"; }

CONTAINER="${CONTAINER:-postgres-filestor}"
DB="${DB:-$(env_val POSTGRES_DB)}"; DB="${DB:-filestor}"
USER="${PGUSER:-$(env_val POSTGRES_USER)}"; USER="${USER:-postgres}"
OUT_DIR="$SCRIPT_DIR/../backups"
mkdir -p "$OUT_DIR"
# mkdir -p leaves an existing directory's mode alone (earlier runs created it
# under the ambient umask), so tighten it and any dumps already in it.
chmod 700 "$OUT_DIR"
find "$OUT_DIR" -maxdepth 1 -type f -name 'filestor-*.sql' -exec chmod 600 {} +
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$OUT_DIR/filestor-$STAMP.sql"

if ! docker ps --format '{{.Names}}' | grep -q "^${CONTAINER}$"; then
  echo "Postgres container '${CONTAINER}' is not running. Start with: docker compose -f db/docker-compose.yaml up -d" >&2
  exit 1
fi

# Dump into a temp file and move it into place only once it is complete and
# verified owner-only, so a failed dump never leaves a partial file that
# looks like a usable backup.
TMP="$(mktemp "$OUT_DIR/.filestor-$STAMP.XXXXXX")"
trap 'rm -f "$TMP"' EXIT

echo "Dumping ${DB} from ${CONTAINER} as ${USER} → ${OUT}"
# Role-neutral: a restore as the least-privilege app role must own every
# object it creates, and can't run the superuser's OWNER/GRANT/extension
# COMMENT statements anyway.
docker exec -i "${CONTAINER}" pg_dump --no-owner --no-privileges --no-comments -U "${USER}" -d "${DB}" > "$TMP"
chmod 600 "$TMP"

DIR_MODE="$(mode_of "$OUT_DIR")"
FILE_MODE="$(mode_of "$TMP")"
if [ "$DIR_MODE" != 700 ] || [ "$FILE_MODE" != 600 ]; then
  echo "Refusing to keep the dump: expected backups/ 0700 and dump 0600, got ${DIR_MODE} and ${FILE_MODE}" >&2
  exit 1
fi

mv "$TMP" "$OUT"
trap - EXIT

LINES=$(wc -l < "$OUT")
BYTES=$(wc -c < "$OUT")
echo "OK — ${LINES} lines, ${BYTES} bytes, mode ${FILE_MODE}"
