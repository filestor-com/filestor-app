# Filestor

**You and your AI agents. One workspace.**

Keep notes, files, issues and boards together in storage you control. Link a
ticket to a board issue, let a coding agent work on it, and follow the related
GitHub pull request through review and merge.

[Self-hosting quick start](#self-hosting-quick-start) · [User guide](https://www.filestor.com/docs) · [Deployment runbook](docs/deployment/README.md)

## Hosting options

| Option | Cost | Who runs Filestor |
| --- | --- | --- |
| Self-hosted | Free under the [Sustainable Use License](LICENSE.md). No subscription or seat fees. | You cover hosting and storage costs and manage updates and backups. |
| Individual | \$10 a month plus a \$1 service charge and applicable tax | Filestor hosts the app for one person. |
| Team | \$10 per person per month plus a \$1 service charge per person and applicable tax | Filestor hosts the app for your workspace. |

[Hosted pricing](https://www.filestor.com/pricing) applies to new subscriptions.
Team billing includes the owner. Billing for each additional member starts
when they join. Pending invitations are free.

## Self-hosting quick start

Start your first workspace on a trusted local machine with authentication
enabled. Docker runs PostgreSQL. Bun starts the backend and the Next.js
frontend on the host. You can sign in before connecting storage. You don't
need Stripe or an email provider to create the first owner.

**For a public server**, follow the [production runbook](docs/deployment/README.md#initial-provisioning)
for HTTPS, persistent secrets, trusted proxies, email and production builds.
Keep the development servers off the public internet.

### 1. Get the source

- Use **x86-64 Linux or an Intel Mac**. The [database image](db/Dockerfile.postgres)
  installs the Linux AMD64 build of `pg_textsearch`. These steps do not
  support native ARM builds, including Apple Silicon.
- Install Git, Bun 1.4.5,
  Node.js 22.12 or newer, Docker with a Compose plugin that supports
  `env_file.required` and `up --wait`, OpenSSL and curl.
- Start with a fresh checkout and an empty database volume.
  For an existing installation, follow the [release procedure](docs/deployment/README.md#release-procedure).

```bash
git clone https://github.com/filestor-com/filestor-app.git
cd filestor-app
bun install --frozen-lockfile
(
  umask 077
  cp -i db/.env.example db/.env
  cp -i backend/.env.example backend/.env
  cp -i frontend/.env.example frontend/.env.local
)
```

### 2. Set the credentials

Run each command separately and paste its output into the named setting.
The backend needs the application password. Keep the administrator password
in `db/.env` only.

| File | Variable | Value |
| --- | --- | --- |
| `db/.env` | `POSTGRES_PASSWORD` | Run `openssl rand -hex 24` for the database administrator. |
| `db/.env` | `POSTGRES_APP_PASSWORD` | Run `openssl rand -hex 24` again for the application. |
| `backend/.env` | `POSTGRES_PASSWORD` | Copy the **application** password from `POSTGRES_APP_PASSWORD`. |
| `backend/.env` | `BETTER_AUTH_SECRET` | Run `openssl rand -hex 32`. |
| `backend/.env` | `FILESTOR_DATA_KEY` | Run `node -p "require('node:crypto').randomBytes(32).toString('base64url')"`. |

Leave the other template values in place. The backend connects as
`filestor_app` at `127.0.0.1:54320`. Keep the environment files private and
back up `FILESTOR_DATA_KEY` securely. You'll need the same key to read saved
storage credentials after a restart or restore.

### 3. Start the database and both apps

Create the external network and database volume once on a fresh Docker host.
The database stack builds PostgreSQL 17.12 with the required `pg_textsearch`
extension. Wait for the health check before starting the apps. The
[root Compose file](docker-compose.yaml) starts only the backend, so use
the database file shown here.

```bash
docker network create filestor-net
docker volume create filestor-postgres-data
docker compose -f db/docker-compose.yaml up --build -d --wait
bun run dev
```

Leave this terminal running. The backend applies migrations and prints a
one-time setup token. In a second terminal, check both endpoints.

```bash
curl -fsS http://localhost:40000/api/health
curl -fsS http://localhost:40000/api/setup/status
```

Expect `{"status":"ok"}` and, on a fresh database, `{"needsSetup":true}`.

### 4. Create the first workspace

Use the setup token from the latest backend start. Run the following command,
then paste the JSON below with your own values. Press Enter and then Ctrl+D
to finish. Use a private terminal because the input will be visible.

```bash
curl -sS -w '\nHTTP %{http_code}\n' -H 'Content-Type: application/json' \
  --data-binary @- http://localhost:40000/api/setup
```

```json
{
  "setupToken": "<one-time token>",
  "email": "you@example.com",
  "username": "owner",
  "password": "<choose a unique password>",
  "organizationName": "My Workspace"
}
```

Expect `HTTP 201` with the user and organization. Open
[Log In](http://localhost:30000/login) and enter your **email address and password**.
You'll land on [Home](http://localhost:30000/home).
See [first-run setup](#first-run-setup) for token errors and recovery.

### 5. Connect your storage

Open [Settings → Storage](http://localhost:30000/settings/storage) and choose
a provider under **Add storage**. Boards and issue databases require
Cloudflare R2. For files, you can also connect Amazon S3 or use the
[Filestor agent](docs/agents/linux.md) to serve folders from a computer.
Follow the [storage guide](http://localhost:30000/docs/storage) for setup
and access checks.

To stop, press Ctrl+C in the app terminal and run
`docker compose -f db/docker-compose.yaml stop` from the repository root.
To restart, run `docker compose -f db/docker-compose.yaml up -d --wait` and
then `bun run dev`. Keep your existing environment files and volumes.

## First-Run Setup

The [first owner request](#4-create-the-first-workspace) uses `POST /api/setup`
on an empty database with auth enabled. There is no setup page. The backend
runs migrations on startup.

- **One backend.** While setup is incomplete, the backend prints a new
  one-time setup token and a sample
  request on each start unless you configure `FILESTOR_SETUP_TOKEN`.
- **Multiple replicas.** Set the same `FILESTOR_SETUP_TOKEN` on every backend
  before startup. Generate it with `openssl rand -hex 32`. Otherwise each
  restart invalidates the previous token.
- **`403 SETUP_TOKEN_INVALID`.** Check the configured value or use the token
  from the latest start.
- **`409`.** Check `GET /api/setup/status` before retrying. Once a user exists,
  sign in with the owner's email address and password. If the first user has
  no organization, authenticated `POST /api/setup/finalize` also requires the
  setup token. That endpoint is for recovery only.

## About this source distribution

This self-hosting edition includes the application, database migrations, storage
agent and [deployment guide](docs/deployment/README.md). The repository links,
documentation and package scripts are adapted for this distribution.

Use `bun run typecheck` in each of `backend/` and `frontend/` to check the
application. For local drive access, follow the [agent build and signing
instructions](agent/README.md) before enrolling a machine.

## License

Filestor is source-available under the [Sustainable Use License v1.0](LICENSE.md).
You can self-host and modify Filestor for personal use, noncommercial use,
or your own internal business operations. Offering paid access to a hosted
instance requires a separate agreement with Mediumworx LLC.

You may share copies only free of charge for noncommercial purposes. Include
the license, preserve the original notices and prominently mark modified copies.
