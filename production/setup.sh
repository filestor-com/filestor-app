#!/usr/bin/env bash
# One production installation per Docker engine. Run as the checkout owner.
set -euo pipefail
cd "$(dirname "$0")"
source ../scripts/compose-setup.sh

validate_domain() {
  local label='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
  [[ ${#1} -le 253 && "$1" =~ ^($label\.)+[a-z]{2,63}$ && "$1" != *.localhost && "$1" != *.local ]] ||
    fail "Use a lowercase public hostname like files.example.com, without https://, a port or a path."
}

[[ -z "${FILESTOR_DOMAIN+x}" ]] || fail "Unset FILESTOR_DOMAIN in your shell. The hostname belongs in production/.env."
if [[ -e .env.mail ]]; then
  [[ ! -L .env.mail && "$(stat -c %a .env.mail)" == 600 ]] || fail "Keep mail settings in a private file. Run chmod 600 .env.mail."
else
  echo "No .env.mail file. Configure mail before using invitations or password resets."
fi
volumes=$(docker volume ls --format '{{.Name}}')
required=(filestor-production-postgres filestor-production-cache filestor-production-caddy)
if [[ ! -e .env && ! -e .env.db && ! -e .env.backend ]]; then
  for volume in "${required[@]}"; do
    if grep -Fxq "$volume" <<< "$volumes"; then
      fail "Found $volume. Return to the original checkout or restore the three production env files."
    fi
  done
  IFS= read -r -p "Public hostname (e.g. files.example.com): " domain
  validate_domain "$domain"
  generate_credentials
  (umask 077; set -C; printf 'FILESTOR_DOMAIN=%s\n' "$domain" > .env)
  for volume in "${required[@]}"; do
    docker volume create "$volume" >/dev/null
  done
else
  for file in .env .env.db .env.backend; do
    [[ -s "$file" && ! -L "$file" ]] || fail "Missing or invalid $file. Restore original production files from backup."
    [[ "$(stat -c %a "$file")" == 600 ]] || fail "Keep $file private. Run chmod 600 $file."
  done
  config=$(cat .env)
  [[ "$config" == FILESTOR_DOMAIN=* ]] || fail "Expected FILESTOR_DOMAIN in production/.env."
  domain=${config#FILESTOR_DOMAIN=}
  validate_domain "$domain"
  for volume in "${required[@]}"; do
    grep -Fxq "$volume" <<< "$volumes" || fail "Missing $volume. Check your Docker context and backups."
  done
  for key in POSTGRES_PASSWORD POSTGRES_APP_PASSWORD; do
    grep -Eq "^${key}=.+" .env.db || fail "Missing $key. Restore production/.env.db from backup."
  done
  for key in POSTGRES_PASSWORD BETTER_AUTH_SECRET FILESTOR_DATA_KEY FILESTOR_SETUP_TOKEN; do
    grep -Eq "^${key}=.+" .env.backend || fail "Missing $key. Restore production/.env.backend from backup."
  done
fi

docker compose up --build -d --wait db backend frontend </dev/null
setup_owner
docker compose up -d --wait proxy </dev/null
echo "Caddy started. Check https://$domain/api/health before signing in at https://$domain/login"
