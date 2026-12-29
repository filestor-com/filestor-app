#!/usr/bin/env bash
# Compose entrypoint for postgres-filestor.
#
# On an UNINITIALIZED data directory, validate the credentials db/initdb needs
# before handing over to the image's own entrypoint. The image runs initdb
# first and the init scripts afterwards, and never reruns them once the data
# directory exists. A refusal from inside an init script would therefore leave
# a running database with no app role and no pg_textsearch. Failing here
# writes nothing, so fixing db/.env and starting again is enough.
#
# Once the directory is initialized this is a plain pass-through.
set -euo pipefail

if [[ ! -s "${PGDATA:-/var/lib/postgresql/data}/PG_VERSION" ]]; then
  bash /docker-entrypoint-initdb.d/10-filestor-app-role.sh --check
fi

exec docker-entrypoint.sh "$@"
