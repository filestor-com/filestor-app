#!/usr/bin/env bash
# Start the loopback-only Compose stack and provision its first owner.
set -euo pipefail
cd "$(dirname "$0")"

fail() { echo "$*" >&2; exit 1; }

docker compose version >/dev/null || fail "Install Docker with the Compose plugin first."
arch=$(docker info --format '{{.Architecture}}') || fail "Start Docker, then run this command again."
[[ "$arch" == x86_64 || "$arch" == amd64 ]] || fail "This database build requires an x86-64 Docker engine."

# Never generate replacement credentials for an existing database, or
# silently create an empty database when switching Docker contexts.
volumes=$(docker volume ls --format '{{.Name}}')
if [[ ! -e .env.db && ! -e .env.backend ]]; then
  if grep -Fxq filestor-local-postgres <<< "$volumes"; then
    fail "Found a local database. Return to the original checkout or restore local/.env.db and local/.env.backend from backup."
  fi
  command -v openssl >/dev/null || fail "Install OpenSSL before running setup."
  (
    umask 077
    set -C
    admin_password=$(openssl rand -hex 24)
    app_password=$(openssl rand -hex 24)
    auth_secret=$(openssl rand -hex 32)
    data_key=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')
    setup_token=$(openssl rand -hex 32)
    printf 'POSTGRES_PASSWORD=%s\nPOSTGRES_APP_PASSWORD=%s\n' "$admin_password" "$app_password" > .env.db
    printf 'POSTGRES_PASSWORD=%s\nBETTER_AUTH_SECRET=%s\nFILESTOR_DATA_KEY=%s\nFILESTOR_SETUP_TOKEN=%s\n' \
      "$app_password" "$auth_secret" "$data_key" "$setup_token" > .env.backend
  )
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

# Only the backend container needs the setup token. Never send it to the
# browser or put the owner's password in command arguments or a file.
pending=$(docker compose exec -T backend bun -e '
  const response = await fetch("http://127.0.0.1:40000/api/setup/status");
  if (!response.ok) throw Error("Could not check setup status");
  console.log((await response.json()).needsSetup);
' </dev/null)
if [[ "$pending" == true ]]; then
  echo "Create the first workspace. You will sign in with your email and password."
  IFS= read -r -p "Owner email: " email
  IFS= read -r -p "Username (e.g. alex): " username
  IFS= read -r -p "Workspace name: " workspace
  [[ -n "$email" && -n "$username" && -n "$workspace" ]] || fail "All fields are required. Run setup again."
  IFS= read -rs -p "Password (8 to 128 characters, hidden): " password
  echo
  IFS= read -rs -p "Confirm password: " confirm
  echo
  [[ -n "$password" && "$password" == "$confirm" ]] || fail "Enter two matching passwords. Run setup again."
  printf '%s\n' "$email" "$username" "$workspace" "$password" | docker compose exec -T backend bun -e '
    const [email, username, organizationName, password] = (await Bun.stdin.text()).split("\n");
    const response = await fetch("http://127.0.0.1:40000/api/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, username, organizationName, password, setupToken: process.env.FILESTOR_SETUP_TOKEN }),
    });
    if (response.status !== 201) {
      console.error("Setup failed (HTTP " + response.status + "). Check the README and run setup again.");
      process.exit(1);
    }
  '
elif [[ "$pending" != false ]]; then
  fail "Unexpected setup status. Check the backend logs."
fi

echo "Sign in at http://localhost:30000/login"
