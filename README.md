# Filestor

**You and your AI agents. One workspace.**

Keep notes, files, issues and boards together in storage you control. Link a
ticket to a board issue, let a coding agent work on it, and follow the related
GitHub pull request through review and merge.

[Local quick start](#self-hosting-quick-start) · [Deploy with Docker Compose and HTTPS](docs/deployment/README.md#deploy-with-docker-compose) · [User guide](https://www.filestor.com/docs)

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

Run Filestor on **your own computer** with Docker Compose. You’ll create a
workspace and sign in at [localhost:30000](http://localhost:30000/login).
You can explore the app before connecting storage. You don’t need a Filestor
subscription, Stripe, an email provider, Bun or Node.js on your computer.

This setup uses HTTP on your computer’s loopback interface. Keep it private.
For a shared server with a domain and HTTPS, use the
[production guide](docs/deployment/README.md). To run the apps outside Docker,
use the [manual installation](#manual-installation) instead. Choose one path.

### Step 1. Check your computer

Use an x86-64 Linux computer or an Intel Mac. Open **Terminal** and run
each command block in order. The first command should print `x86_64`.
The database search extension requires AMD64. Native ARM builds, including
Apple Silicon, are currently unsupported.

```bash
uname -m
```

- **Ubuntu** — Install [Docker Engine with the Compose plugin](https://docs.docker.com/engine/install/ubuntu/).
  For Git and OpenSSL, run `sudo apt update` followed by
  `sudo apt install git openssl`.
- **Other Linux distributions** — Follow the [Docker Engine instructions for your distribution](https://docs.docker.com/engine/install/).
  Install Git, Bash and OpenSSL with your package manager.
- **Intel Mac** — Install [Docker Desktop for Mac](https://docs.docker.com/desktop/setup/install/mac-install/)
  and open it. If Git is missing, run `xcode-select --install` and finish the installer.

Check that the tools are ready. Run Docker as your usual user. You should
see version numbers and a Docker server architecture of `x86_64` or `amd64`.

```bash
git --version
bash --version
openssl version
docker compose version
docker info --format '{{.Architecture}}'
```

If the last command fails, start Docker and check your Docker permissions
before continuing. Use a current Compose plugin that supports
[`up --wait`](https://docs.docker.com/reference/cli/docker/compose/up/).

### Step 2. Download Filestor

Run these commands once. They create a folder named `filestor-app` and open
its `local` folder. Stay in that folder for the rest of the quick start.

```bash
git clone https://github.com/filestor-com/filestor-app.git
cd filestor-app/local
```

### Step 3. Start Filestor and create your account

```bash
bash setup.sh
```

The [setup script](local/setup.sh) generates private credentials, builds
the images and starts [three containers](local/compose.yaml) in order.
The first build can take several minutes and needs an internet connection.
Wait for the account prompts. The script handles the setup token for you.

| Prompt | What to enter |
| --- | --- |
| Owner email | Your email address. Use it to sign in. |
| Username | A short name such as `alex`. |
| Workspace name | A name you’ll recognize, such as `My Projects`. |
| Password | A unique password of 8 to 128 characters. Save it in a password manager. Nothing appears as you type. |
| Confirm password | Type the same password again and press Enter. |

When you see `Sign in at http://localhost:30000/login`, check the services.

```bash
docker compose ps
```

Look for `db`, `backend` and `frontend` with status `healthy`. The database
stores accounts and workspace settings. The backend serves the API on port
40000. The frontend serves the website on port 30000.

### Step 4. Sign in and add storage

1. Open [Log In](http://localhost:30000/login) on the same computer.
2. Use your **email and password** from step 3. You should land on
   [Home](http://localhost:30000/home). Your account already exists, so skip Sign Up.
3. Open [Settings → Storage](http://localhost:30000/settings/storage). Under
   **Add storage**, select a provider and follow the [storage guide](http://localhost:30000/docs/storage).
   Choose Cloudflare R2 for boards and issue databases. For files you can
   also use Amazon S3 or a [Local Drive Agent](docs/agents/linux.md).
4. After connecting storage, open Files and upload a small file. Refresh
   the page to check that it’s still there.

### Stop, restart and back up

Closing Terminal leaves Filestor running. In a new terminal, return to
`filestor-app/local` before running any of these commands.

| Task | Command |
| --- | --- |
| Stop Filestor and keep your data | `docker compose stop` |
| Start it again | `docker compose up -d --wait` |
| Check the services | `docker compose ps` |
| Inspect recent logs locally | `docker compose logs --tail 50` |

Keep the hidden files `local/.env.db` and `local/.env.backend`. Back them
up securely. The backend file contains the key needed to read saved storage
credentials. Keep the Docker volumes `filestor-local-postgres` and
`filestor-local-cache`. The first holds your database and the second holds
preview data. This setup supports one local installation per Docker engine.

To save a database backup while the app is running, run this from
`filestor-app/local`. The command writes a private, dated SQL file to your
home folder. Check that the command succeeds before relying on the backup.

```bash
(umask 077 && docker compose exec -T db pg_dump -U filestor_admin -d filestor --no-owner --no-privileges > "$HOME/filestor-$(date +%Y%m%d-%H%M%S).sql")
```

Store the backup privately with the two environment files. Back up your
storage provider’s data separately. Files, boards and issues live there.

### If something goes wrong

| Symptom | What to do |
| --- | --- |
| Docker cannot connect | Start Docker Desktop or the Docker service. Retry `docker info`. |
| Port already in use | Stop the other app using port 30000 or 40000, then run `bash setup.sh` again. |
| Build interrupted or service unhealthy | Check your internet connection and free disk space. Run `docker compose logs --tail 50`, then retry `bash setup.sh`. Keep logs private. |
| Setup stopped before you finished | Run `bash setup.sh` again. It reuses the credentials and skips account creation if a user exists. |
| Setup returns HTTP 400 | Check your email, try a username like `alex`, and check the password length. Retry `bash setup.sh`. |
| Missing credentials or database volume | Check that you are in the original checkout and using the same Docker engine. Restore missing files from your backup. Avoid generating new keys for an existing database. |
| Login fails | Use `http://localhost:30000/login` and the owner email. The local setup has no email delivery configured. |

## Manual installation


Start your first workspace on a trusted local machine with authentication
enabled. Docker runs PostgreSQL. Bun starts the backend and the Next.js
frontend on the host. You can sign in before connecting storage. You don't
need Stripe or an email provider to create the first owner.

**For a public server**, follow the [production guide](docs/deployment/README.md#deploy-with-docker-compose)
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
a provider under **Add storage**. Boards, issue databases and Agent Context require
Cloudflare R2. For files, you can also connect Amazon S3 or use the
[Filestor agent](docs/agents/linux.md) to serve folders from a computer.
Follow the [storage guide](http://localhost:30000/docs/storage) for setup
and access checks.

Under **Agents**, a workspace owner or admin selects an R2 volume, then
**New → Create Agent Context**. Use **+** to add storage first if needed.
The workspace has one SQLite database on one volume. Choose a volume the
intended members can see. Each member’s list stays private.
Open **Your Context** under that volume to add instructions.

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
