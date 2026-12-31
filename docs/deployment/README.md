# Filestor deployment guide

## Deploy with Docker Compose

Start here for a **new server with a public domain**. You’ll set up one site,
such as `https://files.example.com`, and sign in as its first workspace owner.
The [installer](../../production/setup.sh) builds the app, creates its passwords
and keys, and starts [four services](../../production/compose.yaml). Docker runs
PostgreSQL, the backend, the frontend and Caddy. Caddy handles HTTPS.

- **Trying Filestor on your own computer?** Follow the [local quick start](../../README.md#self-hosting-quick-start).
- **Already running Filestor?** For this Compose installation, see [backups and updates](#back-up-and-update).
  For a manual deployment, see the [release procedure](#release-procedure).
  This installer does not import an existing database.

### 1. Prepare a server and a domain

You need a domain you control and a fresh **x86-64 Linux server** with a
public IP address and SSH access. The database search extension needs AMD64.
This walkthrough uses Ubuntu 24.04 LTS and one installation per Docker engine.

1. In your hosting provider’s firewall, allow inbound TCP **80** and **443**
   for the website. Keep your own SSH access. Leave ports 5432, 30000 and
   40000 closed. Use a host where no other web server owns ports 80 and 443.
2. In your domain’s DNS settings, add an **A** record. For
   `files.example.com`, the name is usually `files` and the value is your
   server’s public IPv4 address. Use DNS-only mode, including on Cloudflare.
   Add an AAAA record only if this server also accepts traffic over IPv6.
3. Replace `files.example.com` throughout this guide with the hostname you
   chose. Connect to the server over SSH and run the remaining commands there.

```bash
uname -m
getent ahostsv4 files.example.com
```

Expect `x86_64` and your server’s IP address. Wait for DNS to update if the
address is wrong. [Caddy’s automatic HTTPS](https://caddyserver.com/docs/automatic-https)
needs public DNS and reachable ports to obtain and renew certificates.

### 2. Install the tools

Use a trusted admin account. Install Git, OpenSSL, curl and a text editor.

```bash
sudo apt update
sudo apt install -y git openssl curl nano
```

Follow [Docker’s Ubuntu installation instructions](https://docs.docker.com/engine/install/ubuntu/)
through the **apt repository** and package installation steps. Include Buildx
and the Docker Compose plugin. If using a non-root account, follow the
[Docker permissions instructions](https://docs.docker.com/engine/install/linux-postinstall/),
then disconnect and reconnect over SSH. Docker group membership grants
root-level access. Give it only to trusted operators.

```bash
docker info --format '{{.Architecture}}'
docker compose version
docker buildx version
```

Check that all three commands succeed without `sudo` and the first prints
`x86_64` or `amd64`. Use a current Compose plugin with `up --wait` and optional
env file support. You do not need to install Bun, Node.js or PostgreSQL.

### 3. Download Filestor

```bash
cd "$HOME"
git clone https://github.com/filestor-com/filestor-app.git
cd filestor-app/production
```

Stay in **`~/filestor-app/production`** for every Compose command below.
The repository root contains a different Compose file.

### 4. Set up outgoing email

Configure mail before inviting anyone or relying on password recovery. You
can create the first owner without it. If you skip this step, the backend
may report an email delivery error during setup. It won’t print a sign-in or
reset link in production.

1. [Set up a sending domain in Cloudflare](https://developers.cloudflare.com/email-service/get-started/send-emails/).
   Verify your sender and create an API token with **Send Email** permission
   for that account. Keep the website’s DNS record in DNS-only mode.
2. Create and open a private file. Enter secrets in the editor so they stay
   out of shell history.

```bash
touch .env.mail
chmod 600 .env.mail
nano .env.mail
```

3. Paste the following three lines, replacing all example values. Save with
   **Ctrl+O**, press **Enter**, then exit with **Ctrl+X**.

```dotenv
CLOUDFLARE_ACCOUNT_ID=your_account_id
CLOUDFLARE_API_TOKEN=your_send_email_token
FROM_EMAIL="Filestor <hello@example.com>"
```

See [auth emails](#auth-emails) for the Resend alternative and its signup
limitations. If adding mail later, run `docker compose up -d --wait backend`
and test delivery with a password reset for your own account.

### 5. Create your workspace

```bash
bash setup.sh
```

Enter the hostname alone, for example `files.example.com`. The first build
downloads images and compiles the website. It can take several minutes.
The installer waits for PostgreSQL and the apps before asking for your account.

| Prompt | What to enter |
| --- | --- |
| Owner email | An address you control. Use it to sign in. |
| Username | A short name such as `alex`. |
| Workspace name | A name such as `Acme Studio`. |
| Password | A unique password of 8 to 128 characters. Save it in a password manager. The terminal hides your input. |
| Confirm password | Enter the same password again. |

The installer handles the one-time setup token and starts Caddy after the
account is created. Keep the generated files private. `.env` holds the hostname,
`.env.db` holds database credentials and `.env.backend` holds the app password,
auth secret, storage encryption key and setup token. Losing the encryption key
can make saved storage credentials unreadable.

### 6. Check HTTPS and sign in

```bash
docker compose ps
curl -I http://files.example.com/login
curl -fsS https://files.example.com/api/health
curl -fsS https://files.example.com/api/setup/status
```

- Expect `db`, `backend` and `frontend` to be healthy and `proxy` to be running.
  Only the proxy publishes host ports.
- The first URL should redirect to HTTPS. Certificate issuance can take a few
  minutes after the proxy starts. Wait for a valid certificate before signing in.
- The API should return `{"status":"ok"}` and `{"needsSetup":false}`.
  If setup is still needed, go back to the server and run `bash setup.sh` again.

Open `https://files.example.com/login` in your browser and use the **owner
email and password**. On Home, open **Settings → Storage → Add storage**.
Choose Cloudflare R2 for boards and issue databases. For files, Amazon S3 or
a [Local Drive Agent](../../agent/README.md) are also options. Follow the
storage guide at `/docs/storage` on your site. Upload a small file and refresh
the page. Check that you can still open it.

### Back up and update

Run commands from `~/filestor-app/production`. For a normal stop and start,
use `docker compose stop` and `docker compose up -d --wait`. External volumes
named `filestor-production-postgres`, `filestor-production-cache` and
`filestor-production-caddy` hold the database, preview cache and TLS state.
Keep them across restarts. A volume on the same server is not a backup.

1. **Make regular backups** and test restores on a separate machine. While
   the database is running, run the [backup helper](../../production/backup.sh).

```bash
bash backup.sh
```

2. The script prints a private folder under your home directory. Check for
   `database.sql`, `revision` and the hidden env files. Copy the whole folder
   to encrypted storage off the server. Treat it like a password. A
   `.partial` file means the dump did not complete. Back up object storage
   and local files separately, including hidden `.filestor` folders.
3. **Before an update**, schedule downtime, stop writes and take a fresh
   backup. Leave the database running. Wait for the backup to succeed and
   copy it off the server before continuing.

```bash
docker compose stop proxy frontend backend
bash backup.sh
```

4. Update the original checkout and rerun the installer. It reuses the
   saved settings and volumes, rebuilds the apps and runs database migrations.
   Repeat [the HTTPS and sign-in checks](#6-check-https-and-sign-in).

```bash
git pull --ff-only
bash setup.sh
```

If an update fails, keep the database and keys intact. An old image may be
incompatible with a migrated database. For recovery, use a fresh database
and matching secrets, keep all backends stopped and API tokens disabled, and
restore as `filestor_app`. Read [backup and restore](#backup-and-restore)
before restoring. The equivalent restore command for this stack, **only on
an initialized, empty recovery database**, is below. Replace the path first.

```bash
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U filestor_app -d filestor < /path/to/backup/database.sql
```

### Troubleshoot the Compose installation

| Symptom | What to check |
| --- | --- |
| Docker permission denied | Reconnect over SSH and retry `docker info` as your deployment user. |
| Address already in use | Check `sudo ss -ltnp` for port 80 or 443. Resolve the conflict before rerunning setup. |
| Network pool overlaps | The app uses `172.30.91.0/28`. Choose a free private subnet in `compose.yaml` and adjust the allocation range and fixed proxy IP together. |
| Build failed or service unhealthy | Check disk space with `df -h`. Inspect `docker compose logs --tail 50 db backend frontend`. Retry `bash setup.sh` after fixing the cause. |
| Setup interrupted or password rejected | Rerun `bash setup.sh` in the same folder. Verify the email, username and password length. The script skips owner creation once a user exists. |
| Certificate error | Check A and AAAA records, firewall rules and `docker compose logs --tail 50 proxy`. Point DNS directly to this server. Keep certificate verification enabled. |
| Missing env file or volume | Confirm the checkout and Docker context. Restore matching files from backup. Never regenerate keys for an existing database. |
| No reset or invitation email | Check the sender and token in `.env.mail`, then recreate the backend with `docker compose up -d --wait backend`. |

Keep logs private. Avoid sharing `docker compose config` output because it
can include passwords. Caddy forwards `/api/*` and the `/agent` WebSocket
directly to the backend. The backend trusts only Caddy’s fixed address.
Adding another proxy or CDN requires a separate [client address review](#client-addresses-and-proxies).

## Manual deployment reference

The remaining sections cover individual services, manual installation and
advanced settings. If the Compose installation works, you’re done. Keep the
root and `db/` Compose commands below separate from the production stack.

## Overview

Filestor runs as two separate services:

- a Bun + Elysia backend
- a Next.js frontend

The backend is responsible for:

- Better Auth endpoints under `/api/auth/*`
- setup and invitation flows
- protected file, root, and search APIs
- Postgres application/auth storage
- full-text search in Postgres (`public.search_index`, BM25-ranked via the
  `pg_textsearch` extension)

The frontend is responsible for:

- the login, signup, invitation, and reset-password flows (first-run setup is an API call)
- the explorer UI
- calling the backend API with the Better Auth session cookie (HttpOnly, Secure, SameSite=Lax). Bearer-token defense-in-depth was removed deliberately — same-origin cookies already authenticate every write, the CORS allowlist blocks cross-origin attackers, and JS-readable bearer tokens would turn any future XSS into instant session theft.

## Recommended Topology

Two-public-hostname topology:

- frontend: `https://filestor.example.com`
- backend: `https://api.filestor.example.com`

Single-domain deployments are also supported when your edge/router sends
`/api/*` and `/agent` to the backend and everything else to the frontend:

- app/API: `https://filestor.example.com`

Local service ports (the defaults this repo's dev + compose setup uses):

- frontend: `30000`
- backend: `40000`

Typical deployment shape:

1. A reverse proxy terminates TLS
2. The proxy forwards the frontend hostname to Next.js
3. The proxy forwards the API hostname to the Elysia backend
4. The backend reaches file bytes over the network — object storage (R2 / S3)
   or a filestor-agent WebSocket tunnel. Local-disk roots were removed in
   migration 0015; nothing needs to be mounted for browsing.
5. Persistent storage is mounted for Postgres and for `FILESTOR_DATA_DIR`
   (the rendered-PDF preview cache)

## Production Requirements

- Bun 1.4.5 on the backend and frontend hosts
- Node-compatible runtime support for Next.js production start
- a reachable Postgres running the custom `db/Dockerfile.postgres` image —
  migration 0016 requires the `pg_textsearch` extension, which upstream
  `postgres:17` doesn't ship and managed providers won't let you install (see
  Operational Notes)
- writable persistent storage for `FILESTOR_DATA_DIR` — office-preview cache
  plus its conversion scratch space, regeneratable, not on the read/write hot
  path. Size it for a few concurrent 100 MB documents on top of the cache
- credentials for the object-storage buckets and/or enrolled filestor-agents
  the workspace's roots point at
- TLS termination in front of both public services

### Optional: LibreOffice for Office previews

PowerPoint (`.pptx`, `.ppt`), legacy Word (`.doc`), and legacy Excel (`.xls`) previews are rendered server-side by converting to PDF on the fly. The backend shells out to `soffice` (LibreOffice in headless mode); install it on the backend host to enable these previews:

```
apt-get install -y libreoffice
```

For containers, select the optional image target explicitly (the default target
keeps LibreOffice optional):

```bash
docker build --target office-preview -t filestor-backend:office-preview backend
```

The target includes Writer, Calc, Impress and Liberation fonts, and runs `tini` as PID 1 so the
LibreOffice processes a timed-out preview kills are reaped. If you add LibreOffice to an image of
your own instead, run it with an init (`docker run --init`, or `init: true` in Compose). Record the built
image ID and converter version when testing or deploying it; distribution package
versions are resolved at build time. Podman can select the same target from
`backend/Containerfile`; Podman execution remains subject to the parity limits
in this runbook. Configure the deployment's backend image/build target explicitly.

When LibreOffice is not available the backend returns `503` and the explorer falls back to a "preview unavailable" panel with a Download button. Modern Word (`.docx`) and Excel (`.xlsx`) previews are rendered client-side and do not require LibreOffice. Converted PDFs are cached for 7 days under `${FILESTOR_DATA_DIR}/preview-cache/<scope>/`, one directory per organization and root, keyed by a hash of the organization, root, path, size and modification time, so cached renderings never cross tenants or roots.

## Environment Variables

### Backend

Required or strongly recommended backend configuration:

| Variable | Example | Notes |
| --- | --- | --- |
| `NODE_ENV` | `production` | Enables production runtime behavior |
| `PORT` | `40000` | Backend listen port. `src/index.ts` defaults to `40000` and compose maps `40000:40000`; the image defaults to `4000`, so the direct container examples explicitly set `PORT=40000` and publish that port. |
| `POSTGRES_HOST` | `db.internal` | Postgres host the backend dials |
| `POSTGRES_PORT` | `5432` | Postgres port (default `5432`) |
| `POSTGRES_USER` | `filestor_app` | The least-privilege app role (`POSTGRES_APP_USER` in `db/.env`), which owns the database and runs the migrations. Never the superuser: with `NODE_ENV=production` the backend refuses to boot as a role holding SUPERUSER, CREATEROLE, CREATEDB, REPLICATION or BYPASSRLS (directly, or through membership in a role that has one or in any predefined `pg_*` role other than `pg_database_owner`). |
| `POSTGRES_PASSWORD` | `<password>` | Password for `POSTGRES_USER` (= `POSTGRES_APP_PASSWORD` in `db/.env`; percent-encoded automatically). Generate a unique one (`openssl rand -hex 24`); with `NODE_ENV=production` the backend refuses known placeholders such as `change-me` at boot. The `db/` stack publishes Postgres only on `127.0.0.1:54320`. |
| `POSTGRES_DB` | `filestor` | Database name (default `filestor`). The backend builds its connection from these `POSTGRES_*` vars — there is no `DATABASE_URL` |
| `FILESTOR_DATA_DIR` | `/var/lib/filestor/data` | Local cache for office-doc preview PDFs (search now lives in Postgres — see migration 0016). |
| `FILESTOR_DATA_KEY` | `<base64url-encoded 32-byte key>` | Required in production for envelope encryption of customer secrets. For rotation, set `FILESTOR_DATA_KEY_PREVIOUS`, restart, run `bun run rotate-secrets` from `backend/`, then restart without the previous key. |
| `FILESTOR_BOARD_CACHE_DIR` | `/var/cache/filestor/boards` | Optional. A private directory for the local copies of bucket boards' database files, cached per ETag. Defaults to `<tmpdir>/filestor-board-cache`; losing it only costs re-downloads. |
| `APP_URL` | `https://filestor.example.com` | Used for invitation and password reset links. **Required in production**: an `https` origin with no path, on a host that isn't loopback (`localhost`, `127.0.0.0/8`, `::1`) or unspecified, or the backend refuses to boot. |
| `BETTER_AUTH_URL` | `https://filestor.example.com` | Public Better Auth base URL. **Required in production**, with the same rule as `APP_URL`. It is the base of the Google redirect URI (`<BETTER_AUTH_URL>/api/auth/callback/google`) and the GitHub App callback. Auth cookies are host-only on `APP_URL`; when `BETTER_AUTH_URL` is a different host (for example, `https://api.filestor.example.com`), the backend relays each Google and GitHub callback once to `APP_URL`, whose `/api` proxy brings it back with the cookies. |
| `BETTER_AUTH_SECRET` | long random secret | Required in production |
| `TRUSTED_PROXIES` | `127.0.0.1,::1` or `none` | **Required in production** — the backend refuses to boot without it. The client address that keys every per-IP rate limit and audit-log IP is the TCP peer; `X-Forwarded-For` is honored only when that peer is listed here (comma-separated IPs/CIDRs, IPv4 or IPv6), walking the chain right to left past trusted hops. Set `none` when clients connect to the backend directly. See [Client addresses and proxies](#client-addresses-and-proxies). A malformed entry refuses to boot. |

Optional backend configuration:

| Variable | Example | Notes |
| --- | --- | --- |
| `RATE_LIMIT_AGENT_CREDENTIAL_MAX` | `60` | Shared requests per resolved client address per minute for agent WebSocket tickets, release polling and update acknowledgements; charged before credential lookup. Positive safe integers only; invalid values fall back to 60. Size for shared-NAT bursts. Like the existing IP budgets, this is per-process. |
| `RATE_LIMIT_AUTH_MAX` | `20` | Failed sensitive-auth requests (sign-in, sign-up, password reset, verification email) allowed per client address per 15 minutes. |
| `RATE_LIMIT_AUTH_ACCOUNT_MAX` | `10` | Failed sensitive-auth requests allowed per targeted account (e-mail or username) per 15 minutes, across all client addresses. |
| `POSTGRES_SSLMODE` | `verify-full` | TLS mode for the Postgres connection. Unset = plaintext, which is correct for the default topology (db stack and backend share a private Docker network; Postgres publishes only on loopback). **Set it whenever the database is reached over a network you don't fully control** — a separate host, a peered VPC, another datacenter. Accepted: `disable`, `prefer`, `require`, `no-verify`, `verify-ca`, `verify-full`; anything else throws at boot rather than silently downgrading. `uselibpqcompat=true` is set alongside it so each mode means what the Postgres docs say — without it `pg` treats `prefer`/`require`/`verify-ca` as `verify-full`, and `require` against a self-signed cert would fail to boot. One driver caveat: `prefer` cannot fall back to plaintext the way libpq does, so it behaves as "TLS without certificate verification". |
| `POSTGRES_SSLROOTCERT` | `/etc/ssl/certs/postgres-ca.pem` | CA bundle path. **Required** for `verify-ca` (the driver refuses without it) and for `verify-full` against a private CA. |
| `FILESTOR_SETUP_TOKEN` | `openssl rand -hex 32` | One-time first-run setup token, 32+ characters (while setup is pending, a shorter value stops the backend at boot). Both `POST /api/setup` and `/api/setup/finalize` must present it as `setupToken`. Unset: while bootstrap is incomplete (no user or no organization) the backend generates one at each start; only the most recently started instance's token is valid, so **set this when running more than one backend replica**. Irrelevant once setup has completed. See [First-run setup](#first-run-setup). |
| `FILESTOR_API_TOKENS_ENABLED` | *(unset)* | API-token kill switch, default off. See [API tokens](#api-tokens). |
| `FILESTOR_BOARD_JOBS_ENABLED` | *(unset)* | Board background jobs, default off; only the literal `true` enables them. See [Board background jobs](#board-background-jobs). |
| `APP_TRUSTED_ORIGINS` | `https://www.filestor.example.com` | Comma-separated alternate frontend origins allowed to initiate auth flows and make credentialed API requests. Keep `APP_URL` as the canonical URL used in generated links. In production every entry must pass the `APP_URL` rule, or the backend refuses to boot. |
| `FILESTOR_OFFICE_MAX_CONCURRENCY` | `2` | Max simultaneous LibreOffice conversions. Any reader can trigger one and each is CPU-bound for up to 60s, so this is a load-shedding control, not a throughput knob. |
| `FILESTOR_OFFICE_MAX_QUEUE` | `16` | How many preview requests may wait for a conversion slot before the endpoint starts answering `503` with `Retry-After`. |
| `FILESTOR_AGENT_MAX_BODY_CALLS` | `8` | Max file transfers (reads, and writes carrying a body) in flight per connected agent. Further ones answer `503` with `Retry-After` instead of queueing. The agent caps its own concurrent reads at 8. Must be a positive integer; anything else fails startup. |
| `FILESTOR_AGENT_READ_BUFFER_BYTES` | `268435456` (256 MiB) | Process-wide budget for agent read bodies, reserved when an agent announces a body and held until the HTTP client has received it (a download stalled for 60 s is cut off). Agent reads that don't fit answer `503` with `Retry-After`. Plain byte count, positive integer; anything else (e.g. `256MB`) fails startup. |
| `MAX_UPLOAD_BYTES` | `52428800` | Upload size cap in bytes. Default `26214400` (25 MiB). Bun rejects any request body more than 5% over this at the socket layer; per-route handlers refuse on `Content-Length` first, `body.size` second. |
| `CLOUDFLARE_ACCOUNT_ID` | `b57...076c` | Cloudflare account id for the primary email-sending channel. |
| `CLOUDFLARE_API_TOKEN` | `cfut_...` | API token with `Send Email` permission for the account above. Used as the Bearer credential on the Cloudflare REST endpoint. |
| `FROM_EMAIL` | `Filestor <noreply@example.com>` | Verified sender address for auth/signup mails. Required by both the Cloudflare and Resend code paths. |
| `CLOUDFLARE_SAAS_ZONE_ID` | `023e...c353` | Optional. Cloudflare zone id for Cloudflare for SaaS custom hostnames used by Notes publishing. |
| `CLOUDFLARE_SAAS_API_TOKEN` | `cfut_...` | Optional. API token with `SSL and Certificates Write` on `CLOUDFLARE_SAAS_ZONE_ID`. Falls back to `CLOUDFLARE_API_TOKEN` when unset. |
| `CLOUDFLARE_SAAS_CNAME_TARGET` | `customers.filestor.example.com` | Optional but required for automated Notes custom-domain routing. Users point their custom-domain CNAME at this target. |
| `CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER` | `frontend-origin.internal` | Optional. Per-hostname custom origin override. Usually leave blank and use the zone fallback origin. |
| `CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SNI` | `:request_host_header:` | Optional. SNI override paired with the custom origin server. |
| `RESEND_API_KEY` | `re_...` | Optional fallback when Cloudflare isn't configured. |
| `GOOGLE_CLIENT_ID` | `...apps.googleusercontent.com` | Enables Google OAuth only when paired with the secret |
| `GOOGLE_CLIENT_SECRET` | `...` | Enables Google OAuth only when paired with the client id |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY_FILE` | *(unset)* | Optional GitHub App for the Board integration: all five or none. A partial set, an unreadable key file or a key that isn't the app's RSA PEM stops the backend at boot; unset leaves connecting off. Mount the private key as a file readable by the backend user, or, where secrets are values rather than files, put the PEM itself in the secret `GITHUB_APP_PRIVATE_KEY` instead of `GITHUB_APP_PRIVATE_KEY_FILE` (multi-line or with literal `\n`; setting both stops the backend). Register the app with read-only Issues, Pull requests, Checks, Commit statuses and Metadata, **Request user authorization (OAuth) during installation** and **Redirect on update**, and the callback URL `<BETTER_AUTH_URL>/api/integrations/github/callback`. Use separate apps for development and production. |
| `GITHUB_APP_WEBHOOK_SECRET` | *(unset)* | Optional, with the GitHub App only: 32 to 256 printable ASCII characters, or boot fails. It enables `POST /api/webhooks/github`, which answers 503 without it, and webhook synchronization. In the app's settings, set the webhook URL `<BETTER_AUTH_URL>/api/webhooks/github`, content type `application/json` and this secret. Subscribe to **Issues**, **Issue comment**, **Label**, **Milestone**, **Repository**, **Pull request**, **Pull request review**, **Check run**, **Check suite** and **Status**. Installation events are always delivered. |
| `STRIPE_SECRET_KEY` | `sk_live_...` | Backend billing needs this plus both plan-price variables. Frontend checkout separately needs `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`. |
| `STRIPE_PRICE_INDIVIDUAL` | `price_...` | Individual base price, $10 per month. |
| `STRIPE_PRICE_TEAM` | `price_...` | Team base price, $10 per member per month. |
| `STRIPE_PRICE_INDIVIDUAL_SERVICE` | `price_...` | Required for new Individual subscriptions. $1 monthly service charge. |
| `STRIPE_PRICE_TEAM_SERVICE` | `price_...` | Required for new Team subscriptions. $1 per member per month. |
| `STRIPE_LEGACY_PRICE_INDIVIDUAL`, `STRIPE_LEGACY_PRICE_TEAM` | `price_...` | Set to the previous price ID of each base price you replace, including the $5 Individual price. |
| `STRIPE_LEGACY_PRICE_INDIVIDUAL_SERVICE`, `STRIPE_LEGACY_PRICE_TEAM_SERVICE` | `price_...` | For each configured legacy base, set its previous service ID even when unchanged. Leave it empty for a single-item legacy plan. |
| `STRIPE_WEBHOOK_SECRET` | `whsec_...` | Required to accept `/api/webhooks/stripe`; it does not enable billing. Configure it before production checkout. From `stripe listen` in dev, or the Stripe dashboard endpoint. |

Do not enable these development-only backend modes in production:

- `AUTH_ENABLED=false`

#### Removed env vars

- `SEARCH_DATA_DIR` — previously read as a back-compat alias for `FILESTOR_DATA_DIR`. Removed alongside the search migration to Postgres (migration 0016). If your deployment config still sets it externally (compose file, k8s manifest, secret manager), update it to set `FILESTOR_DATA_DIR` instead; the backend silently falls back to `~/.filestor/data` when neither is set.

### Frontend

Required or strongly recommended frontend configuration:

| Variable | Example | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `https://api.filestor.example.com` | Public URL that serves backend/API routes. The agent-enrollment UI derives the WebSocket URL (`wss://…/agent`) from this. For single-domain deploys, set it to the app origin that routes `/api/*`. |
| `API_PROXY_URL` | `http://backend:40000` | Optional server-only Next.js rewrite target for `/api/*`. Set this to an internal backend URL when `NEXT_PUBLIC_API_URL` is the public app origin. Falls back to `NEXT_PUBLIC_API_URL` when unset. |
| `MAX_UPLOAD_BYTES` | `52428800` | Server-only. Match the backend file limit in bytes. The default is 25 MiB. Next.js buffers up to 105% per request for multipart overhead. |
| `NEXT_PUBLIC_AUTH_ENABLED` | `true` | Should remain enabled in production |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | `pk_live_...` | Required when Stripe billing is enabled. Loads stripe.js for the signup checkout step and the billing portal redirect. |
| `NEXT_PUBLIC_AGENT_RELEASE_PUBLIC_KEYS` | `<base64 Ed25519 public key>` | **Required for agent enrollment installers.** The agent release signing public key(s), comma-separated, exactly as built into the agent (`publicKeyBase64`, [agent README](../../agent/README.md)). The Storage enrollment card verifies each build's signed release envelope with them before offering its installer; unset or malformed, it offers none. Build-time: pass it as a build arg and rebuild to change it. |

Important frontend notes:

- The browser never makes direct cross-origin requests to the backend — it always hits `/api/*` on the frontend's own origin, and Next.js proxies it. This eliminates CORS preflights entirely, which sidesteps edge-CDN quirks that can strip `Access-Control-Allow-*` headers from OPTIONS responses.
- `NEXT_PUBLIC_*` values are inlined into the frontend bundle at build time, so changing `NEXT_PUBLIC_API_URL` requires `bun run build` + a frontend service restart. `API_PROXY_URL` is server-only, but it affects Next.js rewrites and should be changed with the same rebuild/restart discipline.
- Auth cookies (the session, Better Auth's OAuth state, the signup and invitation Google state) are host-only: no sibling host under a shared parent domain can read or plant them. `COOKIE_DOMAIN` is gone; a production backend with it set refuses to boot. They live on `APP_URL`; a Google or GitHub callback that lands on a separate `BETTER_AUTH_URL` host is relayed once to `APP_URL` so it completes with them. Make alias hostnames (`APP_TRUSTED_ORIGINS`) redirect to `APP_URL`, since a sign-in started on an alias can't complete on another host.

## Filesystem Layout

One practical server layout looks like this:

```text
/opt/filestor/                 # git checkout / application code
/opt/filestor/backend/.env     # backend environment file
/opt/filestor/frontend/.env.local
/var/lib/filestor/data/        # regeneratable office-preview cache and scratch space
```

Storage roots themselves live elsewhere:
- **R2 / S3** — remote object storage; credentials are stored encrypted in Postgres.
- **Agent** — files served by the filestor-agent running on a customer's machine; the agent maintains its own filesystem allowlist via `--allowed-roots`.

Local-disk roots on the backend host were retired in migration 0015 — the backend no longer browses its own filesystem.

## Database bootstrap and backups

Start the separate PostgreSQL 17.12 stack before the application. On a **fresh Docker
host**, create the resources declared `external: true` by the compose files:

```bash
docker network create filestor-net
docker volume create filestor-postgres-data
docker volume create filestor-backend-data
cp db/.env.example db/.env
```

When upgrading from PostgreSQL 17.11, take a backup and review the
[17.12 index maintenance guidance](https://www.postgresql.org/docs/release/17.12/).
Check for affected indexes, including B-tree indexes on `bpchar` columns,
and schedule any necessary reindexing after the update. An image rebuild
does not repair existing index entries.

For an existing installation, retain its environment file and named volumes.
The explicit names prevent Compose from silently creating parallel data volumes.
Generate two different passwords (`openssl rand -hex 24` for each) and put them
in `db/.env`: `POSTGRES_PASSWORD` for `filestor_admin`, and
`POSTGRES_APP_PASSWORD` for `filestor_app`. The example leaves both empty and
bootstrap refuses to start until they are set. First boot initializes the
extension and makes the app role the database owner.

Set `backend/.env`'s `POSTGRES_USER=filestor_app` and `POSTGRES_PASSWORD` to that
app password. The containerized backend uses `POSTGRES_HOST=postgres-filestor`
and `POSTGRES_PORT=5432` on `filestor-net`; a backend running on the host uses
`127.0.0.1:54320`. The admin credentials are for bootstrap, backups and test
administration, not the production app connection. Start the database and wait
for it to be healthy before starting the backend:

```bash
docker compose -f db/docker-compose.yaml up --build -d --wait
```

### Podman volume limitation

Docker and Podman resources are separate. On a **fresh Podman host**, create
its external network once and prepare the DB environment file:

```bash
podman network create filestor-net
cp db/.env.example db/.env
```

Keep an existing network/environment file when operating an existing stack.
Configure both DB passwords and the backend app-role credentials as described
above; creating the network in Docker does not create it in Podman. Start the
Podman DB stack and wait for the Postgres container to be healthy before any
Podman backend command below:

```bash
podman compose -f db/podman-compose.yaml up --build -d
```

Podman uses `db/podman-compose.yaml` and `podman-compose.yaml` on this external
network. Those two manifests currently declare empty volume entries, so their Compose provider
manages project-scoped volumes; pre-creating the unscoped Docker-style names does
not make the Podman Compose stacks use them. Inspect the existing containers'
mounts and preserve their Compose project identity before operating them.
Explicit external-volume/name parity is an unresolved configuration gap, not an
exception to the retention requirement. It needs a separately scoped config
change; do not change an existing stack's volume identity without backup and
migration. Direct `podman run` below explicitly names its backend cache volume;
that is distinct from Podman Compose's cache volume. The backup commands below
use Docker; a Podman operator must target the actual Podman database container.

### Backup and restore

Migrations run on backend startup. Before a risky migration, run
`./db/backup-db.sh`; it writes role-neutral dumps to gitignored `backups/`
(directory `0700`, dumps `0600`). **Never run `docker compose down -v` without
an explicit backup.** Keep the encryption keys securely alongside your recovery
plan; a database dump cannot replace `FILESTOR_DATA_KEY`.

A board's issues, comments, GitHub copies and images live in its workspace's
own R2 root, under `.filestor/boards/<id>/`, not in Postgres. Postgres keeps
only the board catalog, receipts, jobs, the outbox and image write intents and
purges. Migration `0082_board_data_tables_dropped` (S1l-4b) **deletes every
board not in a root** and drops the old Postgres board-data tables, so take a
backup before upgrading past it if any such board matters.

Back up issue database files under
`.filestor/issues/<database-id>/issues.sqlite.gz` in each configured R2
root. Preserve the data keys needed to verify signed receipts and audit
events. The Postgres backup includes catalogs, grants, prefix reservations,
final-deletion tombstones and audit delivery IDs. Board files own ticket
links. Restore matching object versions and Postgres state where possible.
An older file can lose later writes and reuse display numbers. Verify the
database and ticket IDs before reconciling a missing link. A matching
display key alone cannot establish lineage.

For Agent Context, stop old backend writers before upgrading. Existing
instructions remain readable until a manager chooses an R2 volume under
Agents. Creation transfers those instructions to a private list per member.
Back up `.filestor/agents/<database-id>/context.sqlite.gz` together with
the matching Postgres catalog and `FILESTOR_DATA_KEY`. Pause writes during
the backup. An older object may lack the records the catalog refers to.
The secret rotation command also rotates the wrapping of personal list keys.

Before restoring, stop every backend replica and set
`FILESTOR_API_TOKENS_ENABLED=false` in every deployment configuration. A snapshot
can resurrect revoked credentials. Restore into a freshly initialized database,
as the app role so it owns the restored objects:

```bash
docker exec -i postgres-filestor psql -v ON_ERROR_STOP=1 -U filestor_app -d filestor < backups/filestor-<stamp>.sql
```

Use the actual dump filename in place of `<stamp>`. Keep token authentication
and issuance disabled after the restore. Before any future re-enablement,
invalidate **all restored PATs**, discard restored in-flight issuance/approval
state and verify that none can be reused. Do not assume an old snapshot preserves
revocation, or replay old acceptance state.
Browser-session recovery is separate from the API-token kill switch.

Never restore as the superuser; superuser-owned objects prevent the app role from migrating/querying. Do not delete or
reinitialize an existing volume as part of a routine restart.

## Initial Provisioning

### 1. Check out the repository

```bash
git clone https://github.com/filestor-com/filestor-app.git /opt/filestor
cd /opt/filestor
```

### 2. Install dependencies

```bash
bun install --frozen-lockfile
```

### 3. Create persistent directories

```bash
mkdir -p /var/lib/filestor/data
```

Make sure the service user can write to:

- `/var/lib/filestor`
- `/var/lib/filestor/data`

### 4. Create backend environment file

Example `backend/.env`:

```bash
NODE_ENV=production
PORT=40000
POSTGRES_HOST=db.internal
POSTGRES_PORT=5432
POSTGRES_USER=filestor_app
POSTGRES_PASSWORD='<app-role password from db/.env>'
POSTGRES_DB=filestor
FILESTOR_DATA_DIR=/var/lib/filestor/data
APP_URL=https://filestor.example.com
APP_TRUSTED_ORIGINS=https://www.filestor.example.com
# The frontend origin: /api/auth/* reaches the backend through its /api proxy.
BETTER_AUTH_URL=https://filestor.example.com
BETTER_AUTH_SECRET=replace-with-a-long-random-secret
# Required in production: the reverse proxies in front of the backend, or
# `none` for direct exposure — see "Client addresses and proxies" below.
TRUSTED_PROXIES=127.0.0.1,::1
FILESTOR_DATA_KEY='<base64url-encoded 32-byte key>'

# Email delivery — Cloudflare REST API is the primary channel; Resend
# is an optional fallback used only when the two Cloudflare vars are unset.
CLOUDFLARE_ACCOUNT_ID=
CLOUDFLARE_API_TOKEN=
FROM_EMAIL='Filestor <noreply@example.com>'
RESEND_API_KEY=

# Optional Notes custom domains via Cloudflare for SaaS
CLOUDFLARE_SAAS_ZONE_ID=
CLOUDFLARE_SAAS_API_TOKEN=
CLOUDFLARE_SAAS_CNAME_TARGET=customers.filestor.example.com

# Optional Google OAuth
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
```

### 5. Create frontend environment file

Example `frontend/.env.local`:

```bash
# Canonical app origin and any aliases. Keep these in sync with the backend so
# auth and frontend custom-domain routing recognize the same application hosts.
APP_URL=https://filestor.example.com
APP_TRUSTED_ORIGINS=https://www.filestor.example.com

# Public URL that serves backend/API routes.
#   - the agent-enrollment UI derives the agent WS URL from this.
#   - for single-domain deploys, set this to the public app origin.
# The browser itself always fetches /api/* same-origin (BASE_URL is "").
NEXT_PUBLIC_API_URL=https://api.filestor.example.com

# Optional server-only internal target for Next.js /api/* rewrites.
# Set this for single-domain deploys when NEXT_PUBLIC_API_URL is the app origin.
API_PROXY_URL=

NEXT_PUBLIC_AUTH_ENABLED=true
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_live_…
```

### 6. Build the frontend

```bash
cd /opt/filestor/frontend
bun run build
```

The build inlines every `NEXT_PUBLIC_*` value as a string literal, so changing any of them requires a fresh `bun run build` followed by a frontend service restart.

### 7. Start the services

Complete [database bootstrap](#database-bootstrap-and-backups) first. The native
backend uses the database address in its environment; the following container
examples use the DB stack on the same engine's `filestor-net` network. For those
examples, set `POSTGRES_HOST=postgres-filestor`, `POSTGRES_PORT=5432`,
`PORT=40000` and `FILESTOR_DATA_DIR=/var/lib/filestor/data` in `backend/.env`;
retain the app-role credentials. Set `TRUSTED_PROXIES` for that topology using
[Client addresses and proxies](#client-addresses-and-proxies); host-loopback
proxy addresses are not the container network gateway. Replace all placeholder
secrets before startup.

Backend:

```bash
cd /opt/filestor/backend
NODE_ENV=production bun run src/index.ts
```

Backend with Docker:

```bash
cd /opt/filestor/backend
docker build -t filestor-backend .
docker volume create filestor-backend-data
docker run --rm --network filestor-net \
  -p 127.0.0.1:40000:40000 \
  -v "$(pwd)/.env:/app/.env:ro" \
  -v filestor-backend-data:/var/lib/filestor/data \
  filestor-backend
```

The entrypoint sources the mounted `/app/.env` before startup, so that file
must use shell-compatible assignments (quote values containing spaces). Its
values override even explicitly passed `-e` options. These examples use that
file as the configuration source and require `PORT=40000` as above, overriding
the image's `4000` default. The volume holds the regeneratable preview cache;
search indexes live in Postgres.

Backend with Docker Compose (start the separate `db/` Postgres stack first):

```bash
cd /opt/filestor
docker compose -f db/docker-compose.yaml up --build -d   # database
docker compose up --build -d backend                     # backend
```

The root `docker-compose.yaml` builds the backend image from `./backend`; that context contains the browser-safe shared workspace consumed by both applications. It reads environment values from `./backend/.env` and persists `/var/lib/filestor/data` in the named `filestor-backend-data` volume.

The backend image runs as the unprivileged `bun` user (uid 1000). A new, empty volume takes that ownership on first mount. A volume first used by an older, root-running image stays root-owned and the preview cache cannot write to it; fix it once from the repository root (`podman-compose -f podman-compose.yaml` in place of `docker compose` for the Podman stack):

```bash
docker compose run --rm --no-deps --user 0 --entrypoint chown \
  backend -R 1000:1000 /var/lib/filestor/data
```

Backend with Podman:

```bash
cd /opt/filestor/backend
podman build -t filestor-backend -f Containerfile .
podman volume create filestor-backend-data
podman run --rm --network filestor-net \
  -p 127.0.0.1:40000:40000 \
  -v "$(pwd)/.env:/app/.env:ro" \
  -v filestor-backend-data:/var/lib/filestor/data \
  filestor-backend
```

Backend with Podman Compose (read the [volume limitation](#podman-volume-limitation)
first and retain the existing project's identity):

```bash
cd /opt/filestor
podman compose -f db/podman-compose.yaml up --build -d
podman compose -f podman-compose.yaml up --build -d backend
```

The root `podman-compose.yaml` uses the same `./backend` context with `Containerfile`, reads environment values from `./backend/.env`, and mounts its Compose-managed backend-data volume at `/var/lib/filestor/data`. PostgreSQL remains a separate stack under `db/` for both Compose variants; Podman's volumes do not yet have Docker's explicit external names.

Frontend:

```bash
cd /opt/filestor/frontend
# next start defaults to 3000; pin it to the port the reverse proxy targets.
NODE_ENV=production bun run start -- --port 30000
```

### First-run setup

On an empty database, create the first organization and owner with `POST /api/setup`, presenting the setup token: the value of `FILESTOR_SETUP_TOKEN`, or the token the backend logged at its most recent start. Without the right token the eligible bootstrap request answers `403 SETUP_TOKEN_INVALID`. Once a user exists, `/api/setup` answers 409. If that user still has no organization, the authenticated `/api/setup/finalize` recovery path also requires the token. Bootstrap is complete only when both a user and the first organization exist. Finalize is intentionally recovery-only; normal first-user setup uses `POST /api/setup`, and normal signup/login keeps automatic workspace provisioning.

```bash
curl -X POST https://api.filestor.example.com/api/setup -H 'content-type: application/json' \
  -d '{"setupToken":"<token>","email":"owner@example.com","username":"owner","password":"<password>","organizationName":"Example"}'
```

## Process Management

For a real deployment, run both services under a process manager such as `systemd`.

### Example `systemd` service for backend

`/etc/systemd/system/filestor-backend.service`

```ini
[Unit]
Description=Filestor backend
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/filestor/backend
EnvironmentFile=/opt/filestor/backend/.env
ExecStart=/usr/local/bin/bun run src/index.ts
Restart=always
RestartSec=5
# Must exceed the total 35 s shutdown budget (see "Custom-hostname sweep").
TimeoutStopSec=40

[Install]
WantedBy=multi-user.target
```

### Example `systemd` service for frontend

`/etc/systemd/system/filestor-frontend.service`

```ini
[Unit]
Description=Filestor frontend
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/filestor/frontend
EnvironmentFile=/opt/filestor/frontend/.env.local
Environment=NODE_ENV=production
ExecStart=/usr/local/bin/bun run start -- --port 30000
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Then enable and start them:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now filestor-backend
sudo systemctl enable --now filestor-frontend
```

## Reverse Proxy

Filestor expects the backend and frontend to be exposed through stable public URLs.

### Example Nginx configuration

Set the upload request limit at every hop.
With the default 25 MiB file limit, allow 27,525,120 bytes per request on
both hosts. For a 50 MiB file limit set `MAX_UPLOAD_BYTES=52428800` on the
backend and the Next.js server and use `client_max_body_size 55050240;` in
both blocks below. Pass the setting to the frontend at build and start.
For the frontend image, use `--build-arg MAX_UPLOAD_BYTES=52428800` to
set both. Restart after changing it. Budget for concurrent buffered requests
before increasing the limit. A smaller intermediary can reject or truncate a valid upload
before the app sees it.

Frontend:

```nginx
server {
    listen 443 ssl http2;
    server_name filestor.example.com;
    client_max_body_size 27525120;

    location / {
        proxy_pass http://127.0.0.1:30000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

Backend:

```nginx
server {
    listen 443 ssl http2;
    server_name api.filestor.example.com;
    client_max_body_size 27525120;

    location / {
        proxy_pass http://127.0.0.1:40000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
    }
}
```

### Client addresses and proxies

Per-IP rate limits and audit-log IPs use the client address: the TCP peer of the connection, or, when that peer is listed in `TRUSTED_PROXIES`, the right-most `X-Forwarded-For` entry that is not itself a trusted proxy. No other header (`X-Real-IP`, `CF-Connecting-IP`) is ever believed, and production refuses to boot until `TRUSTED_PROXIES` is set.

| Topology | `TRUSTED_PROXIES` |
| --- | --- |
| Clients connect straight to the backend | `none` |
| nginx/Caddy on the same host, backend run natively (systemd) | `127.0.0.1,::1` |
| nginx/Caddy on the host, backend in `docker-compose.yaml` / `podman-compose.yaml` (published port `40000`) | the gateway of the backend's container network — a host-local connection to a published port reaches the container from that gateway, not from `127.0.0.1`. Docker: `docker network inspect filestor-net -f '{{(index .IPAM.Config 0).Gateway}}'` (e.g. `172.18.0.1`). List the single gateway address, not the whole subnet. |
| Cloudflare → nginx → backend | nginx's address plus [Cloudflare's IP ranges](https://www.cloudflare.com/ips/) |
| Edge proxy → Next.js frontend → `/api/*` rewrite → backend | the frontend's address (for example its Docker network CIDR), plus any proxy between it and the backend |

Rules for every listed proxy:

- It must **append** its peer to `X-Forwarded-For` (nginx `$proxy_add_x_forwarded_for`, as above), never pass a client's header through untouched.
- The Next.js rewrite proxy forwards `X-Forwarded-For` unchanged and adds nothing. Trust the frontend only when an appending edge proxy sits in front of it; a frontend reachable directly from the Internet must not be listed, or clients could choose their own address.
- List only addresses an Internet client cannot connect from.
- Check the result after deploying: sign in and look at the newest audit-log row's IP. It must be your own public address, not the proxy's or the container gateway's. If it shows the proxy, that peer isn't listed; if it shows an address you didn't expect, something in the chain is passing `X-Forwarded-For` through.

If you deploy behind different infrastructure, keep these invariants:

- `APP_URL` must match the user-facing frontend URL
- `APP_TRUSTED_ORIGINS` must be set on both services when alternate app hostnames are supported
- `BETTER_AUTH_URL` must match the public URL that serves `/api/auth/*` and is registered with Google and GitHub; when it is not `APP_URL`'s host, `APP_URL` must still proxy `/api/*` to the backend, which relays the provider callbacks there
- `NEXT_PUBLIC_API_URL` must match the public URL that serves backend/API routes
- `API_PROXY_URL` is only needed when Next.js rewrites should call a different internal backend URL

## Google OAuth

Google OAuth is only enabled when both of these backend variables are set:

- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`

Recommended Google OAuth configuration:

1. Set the production frontend and backend origins in your Google app
2. Set the redirect URI to the Better Auth callback endpoint

The redirect URI is `<BETTER_AUTH_URL>/api/auth/callback/google`. For example,

```text
https://api.filestor.example.com/api/auth/callback/google
```

A single-domain install uses its one origin. With a separate auth host the callback is relayed once to `APP_URL`, where the host-only cookies are.

If only one backend Google credential is set, the backend logs a warning and Google sign-in remains disabled.

## Notes Custom Domains

Note publishing can serve user-owned domains through Cloudflare for SaaS. TXT verification only proves ownership to Filestor; production routing also needs a Cloudflare custom hostname and a customer CNAME pointed at your SaaS target.

Cloudflare setup for the Filestor zone:

1. Enable Cloudflare for SaaS on the frontend zone.
2. Configure a proxied fallback origin that routes to the Filestor frontend.
3. Create a proxied SaaS CNAME target, for example `customers.filestor.example.com`, that points at the fallback origin.
4. Set `CLOUDFLARE_SAAS_ZONE_ID`, `CLOUDFLARE_SAAS_API_TOKEN`, and `CLOUDFLARE_SAAS_CNAME_TARGET` on the backend.

Runtime behavior:

- When a user saves a custom domain, Filestor shows a `_filestor.<domain>` TXT record.
- After the TXT record verifies, the backend creates or refreshes a Cloudflare custom hostname with HTTP domain control validation.
- Settings → Publishing (`/settings/publishing`) then shows the CNAME target. The user's DNS should contain a CNAME for their custom host, such as `www.example.com`, pointing to `CLOUDFLARE_SAAS_CNAME_TARGET`.
- Filestor only shows/copies `https://<custom-domain>/<note>` links after Cloudflare reports both hostname status and SSL status as `active`.

If the SaaS env vars are not configured, Filestor keeps the legacy self-hosted behavior: TXT-verified domains are treated as routable, assuming your own reverse proxy/TLS layer already accepts those hostnames.

## Custom-hostname sweep

With the SaaS env vars configured, the backend runs a **report-only** reconciliation of the zone's custom hostnames: a boot run, then every 15 minutes (± 10 % jitter). `FILESTOR_CUSTOM_HOSTNAME_SWEEP=off|report` controls it (default `report`).

**What deletes.** Only two paths ever delete a Cloudflare custom hostname, and both go through the guarded delete (the hostname lock, a claims re-read and a fresh provider read of the object's ownership marker, immediately before the delete):

- the inline cleanup after a user changes or clears their custom domain (user-triggered; independent of the sweep mode);
- the operator script below.

The sweep never deletes.

**Reading the report.** Each run logs one `custom_hostname_sweep.run` summary line (`target`, `cycleId`, `pages`, `listed`, counts per classification, `gaps`, `detailGets`, `budgetExhausted`, `cycle`, `wrapPhase`, `danglingCount`, `emittedThisRun`, `durationMs`). When a cycle finalizes, it emits `custom_hostname_sweep.detail` lines for `orphan_candidate`, `unclassified` and `unowned` objects and for dangling stored IDs.

- The report is **advisory**. Detail lines are emitted **at least once**: deduplicate them on `dedupKey`. Coverage is **best effort** (Cloudflare's list order is unspecified), so an object or profile can be missed in a cycle; nothing guarantees a later cycle reports it.
- An `orphan_candidate` is a Filestor-owned object, older than 30 minutes, that no profile stores and whose hostname no verified profile holds. An `unclassified` object lacked a usable creation time or could not be read.
- A **dangling** stored ID (`reason: notSeen` or `gone`) names a profile whose stored object was not seen in the cycle or is gone. Remedy: refresh that profile's custom-domain routing.
- **Unowned objects are reported for awareness only.** This runbook does not authorize removing them in Cloudflare, and they cannot be removed safely while the service runs: `referencedBy` is informational, and an empty value does not make removal safe. Removing an unowned object is out of scope.

**Operator delete procedure.** Always run from `backend/`, so Bun loads `backend/.env`:

1. Copy the chosen IDs from a reviewed report.
2. Dry run: `cd backend && bun scripts/custom-hostname-delete.ts --ids <id,id,…>` (at most 200 IDs, no duplicates). It runs every guarded check under the hostname lock and never deletes.
3. Review the `wouldDelete` lines and keep the printed receipt (`{"receipt":"v1",…}`), which lists only the `wouldDelete` IDs.
4. Confirm: `cd backend && bun scripts/custom-hostname-delete.ts --confirm --receipt '<receipt>' --ids <the receipt's ids>`. `--ids` must equal the receipt's `ids` exactly, in order.
5. Keep the JSON output (one line per ID, then a summary).
6. If the sweep publishes a new report in between, the confirmed run is refused (exit `4`); repeat the dry run.

Exit codes: `0` complete; `1` at least one `failed` or `ambiguous` (investigate before re-running); `2` no provider configured; `3` another operator run holds the lock; `4` receipt refused; `5` invalid arguments; `6` target unavailable (zone read failed or no `account.id`); `7` incomplete: some ID was `skipped:*`, re-run a dry run with those IDs. `8` operator lock unavailable: the database connection or the lock query failed or timed out; nothing ran. `deleted` and `notFound` are terminal.

**Stop grace.** On `SIGTERM` the backend closes provider deletions, stops the sweep and stops listening. It then waits up to 30 s, side by side, for in-flight HTTP requests to finish and for background tasks to drain (an in-flight guarded delete needs at most 20 s). After that it force-closes any remaining connection, such as agent WebSockets or a request still running at the deadline, and only then closes the database. The force-close and the database close share 5 s, so the whole shutdown takes at most 35 s. The orchestrator's stop grace must exceed that budget: the compose files set `stop_grace_period: 40s`, and a `systemd` unit needs `TimeoutStopSec=40` or more. A shorter grace or a `SIGKILL` can cut an in-flight delete short; the next report surfaces any resulting dangling stored ID.

## Board background jobs

Board's asynchronous work (asset cleanup, GitHub pull request refreshes and reconciliation) runs
**inside the long-running backend process**; there is no separate worker
service, and scale-to-zero or request-only hosting cannot run it. `FILESTOR_BOARD_JOBS_ENABLED`
is read once at startup and enables the runtime only for the literal `true`.

- Jobs, tenants and process heartbeats live in Postgres (`board_job`,
  `board_job_tenant`, `board_job_process`); include them in backups and restores.
- Every enabled replica heartbeats every 10 seconds; a heartbeat older than
  30 seconds stops admitting job-backed commands, which then answer 503
  `BOARD_JOBS_UNAVAILABLE`. Stored work survives and resumes on the next
  compatible process.
- At most 4 slices run across the deployment and 1 per workspace, whatever
  the replica count.
- The asset cleanup consumer runs too. A board's images live in its own
  root, under `.filestor/boards/<id>/assets/` (there is no operator image
  store, and no `FILESTOR_BOARD_ASSET_*` variables). Image
  uploads are offered whenever `FILESTOR_BOARD_JOBS_ENABLED=true`. Purge
  instructions and sweep receipts live in `board_asset_purge` (with
  `board_asset_write`). A purge completes only after its delayed passes at
  T+1 hour and T+24 hours both confirm the objects are gone; a provider error
  retries and never completes a pass. Deleting a board purges its images
  before its row goes, so leave `FILESTOR_BOARD_JOBS_ENABLED=true` until its
  delete job reports done.
- The same runtime drains `issue_database.audit_sweep` and runs
  `issue_database.delete`. Keep compatible consumers running through
  deletion. A pending deletion keeps the root occupied until the file
  purge and final catalog transaction succeed. Restoring an old Board file
  can reintroduce dormant links, so retain final-deletion tombstones.
- Shutdown closes admission and stops claiming first, drains running slices
  inside the existing 30-second drain, aborts what remains and closes the
  database within the 5-second close budget. Keep the 40-second container
  stop grace in both compose definitions.
- Every minute each replica logs `board jobs: {…}` with queued, running,
  retry, paused and failed counts per kind and the oldest eligible wait,
  without payloads or URLs. It warns when an eligible job has waited more
  than 5 minutes; alert on that warning and on a missing heartbeat.
- Rollback: unset the flag. Admission and polling stop and rows are kept;
  re-enable only with compatible consumers.

## API tokens

Before rolling out database pairing,
drain older lineage readers and writers and apply migration 0094. Existing
links remain in Board files. Managers must select the corresponding Board
in each issue database’s settings to reactivate links for that pair.

Apply migration 0093 before deploying Issues token access.
It extends the scope checks on tokens, mint intents and security audit events.
Keep the existing operator switch and Board grants unchanged. For an agent
that reads and changes lineage, grant `boards:read`, `boards:write` and
`issues:read`. Add `issues:write` for ticket changes. Database management
uses a separate grant. Mixed versions can reject the new scopes, so wait for
all replicas before issuing them.

`FILESTOR_API_TOKENS_ENABLED` is the single operator switch for personal API tokens. It is off unless set to the literal `true` (with `AUTH_ENABLED=true`), and it is read once when the backend starts.

- **Off (default).** Token issuance, browser approval and action-proof routes are not mounted, and every request carrying `Authorization: Bearer` is refused. Behavior is the same as before tokens were wired.
- **On.** Signed-in users can create tokens through fresh reauthentication, tokens authorize their scoped routes, and sensitive token actions wait for a browser approval. The backend refuses to start unless `APP_URL` and `BETTER_AUTH_URL` are exact `https` origins with no path. The per-address token budget uses the same client address as every other limiter (`TRUSTED_PROXIES`).
- **Kill.** Set it off (or unset it) and restart. Every existing token is then refused; none is deleted, and the tokens work again, until their expiry, if the switch is turned back on. To end one token for good, revoke it. Open issuance and approval flows simply expire.

Keep API tokens disabled in production for this release.

## Auth Emails

Invitation, verification, password-reset, and signup-code emails go through Cloudflare's REST API (`/accounts/<id>/email/sending/send`) when `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, and `FROM_EMAIL` are all set. The API token needs the *Send Email* permission scoped to that account; the `FROM_EMAIL` address must be a verified sender in the same Cloudflare account.

If Cloudflare isn't configured, the backend falls back to Resend when `RESEND_API_KEY` and `FROM_EMAIL` are both set. Note: the signup-wizard verification codes (`POST /api/signup/send-verification`) only use the Cloudflare path — they do not fall back to Resend.

If neither is configured:

- a local runtime (`NODE_ENV` unset, `development`, or `test` — `bun run dev` and the Playwright suite) logs the generated URLs to stdout instead of sending email
- every other runtime, including `NODE_ENV=production` (which the backend image sets), refuses the send with an error and logs nothing: these URLs are bearer capabilities (password reset, verification, invitation), so they must never reach a log pipeline. `APP_URL` / `BETTER_AUTH_URL` pointing at localhost does **not** re-enable logging — a local trial of the Docker image needs an email provider, or run the backend with `bun run dev` instead

For production, configure either:

- `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` + `FROM_EMAIL` (preferred), or
- `RESEND_API_KEY` + `FROM_EMAIL`

## Release Procedure

When deploying a new version:

1. Pull the latest code on the server
2. Run `bun install --frozen-lockfile`
3. Rebuild the frontend if any frontend code or `NEXT_PUBLIC_*` values changed
4. Restart the backend service
5. Restart the frontend service
6. Verify health and login flows before declaring the rollout complete

## Post-Deploy Validation

Validate these after each deploy:

- backend health endpoint returns success:

```bash
curl https://api.filestor.example.com/api/health
```

- frontend loads without runtime config errors
- login works with username/password
- setup is blocked once an owner exists (`409`). Before setup, a valid request without the setup token returns `403`
- existing organizations can browse configured roots
- search returns results after reindexing
- invitations and password reset links open the correct frontend pages

## Operational Notes

- The backend runs Postgres migrations automatically at startup against the Postgres configured via `POSTGRES_*` (no `DATABASE_URL`)
- **Postgres must run the custom image (`db/Dockerfile.postgres`)**. Migration 0016 requires the `pg_textsearch` extension, which the upstream `postgres:17` image does not ship. Managed Postgres services (RDS / Cloud SQL / Neon / Supabase / Heroku) cannot install arbitrary extensions and will reject migration 0016 — for those targets, run the database on a self-hosted Postgres built from `db/Dockerfile.postgres`. It runs as its own compose stack (`db/docker-compose.yaml`) on the shared external `filestor-net` network. The stack sets `shm_size: 2560m` because pg_textsearch keeps BM25 state in `/dev/shm`, and the 64 MB container default crashes the cluster once that state outgrows it. Changing `shm_size` takes effect only when `postgres-filestor` is recreated (`docker compose -f db/docker-compose.yaml up -d`), which restarts Postgres; see Postgres shared memory.
- Search lives in the `public.search_index` table (BM25-ranked via `pg_textsearch`). The legacy per-org SQLite directory layout was retired in migration 0016
- Protected routes depend on Better Auth request resolution, not legacy JWT middleware
- **Browser sessions use HttpOnly cookies.** Better Auth's `bearer()` plugin remains removed. Separate scoped personal API tokens use the default-off composition described under [API tokens](#api-tokens); they are not browser session tokens.
- The local auth bypass exists for development only and should stay disabled in production
- In-memory per-IP/account rate-limit buckets, agent-WS tickets, the agent registry, and the notes/publish caches are **per-process**. Running N replicas multiplies those in-memory limits by N; the caches are independent per pod. Size those limits accordingly, or pin the affected traffic to one replica. The API-token/action-proof budgets and the per-user custom-domain verify/refresh budget use Postgres and hold across replicas.

## Troubleshooting

### Backend fails to start in production

Check for:

- missing `BETTER_AUTH_SECRET` or missing/invalid `FILESTOR_DATA_KEY`
- `FILESTOR_SETUP_TOKEN` shorter than 32 characters while first-run setup is still pending
- missing or malformed `TRUSTED_PROXIES` (set `none` for direct exposure, or the proxy IPs/CIDRs — see [Client addresses and proxies](#client-addresses-and-proxies))
- unreachable Postgres (`POSTGRES_HOST`/`POSTGRES_PORT`) or wrong `POSTGRES_USER`/`POSTGRES_PASSWORD`
- `POSTGRES_USER` is the superuser (or another role with SUPERUSER, CREATEROLE, CREATEDB, REPLICATION or BYPASSRLS (directly, or through membership in a role that has one or in any predefined `pg_*` role other than `pg_database_owner`)): a production backend refuses to boot. Point it at the `filestor_app` role `db/initdb` created. A data volume initialized before `db/initdb` existed has no app role and its objects are owned by the superuser; running the `db/initdb` statements on it isn't enough (they change only the database owner), so take a dump with `./db/backup-db.sh` if you need the data, recreate the volume, and restore the dump as `filestor_app` (`psql -v ON_ERROR_STOP=1 -U filestor_app -d filestor < backups/<dump>.sql`) so the app role owns every restored object
- Postgres running stock `postgres:17` instead of the custom `db/Dockerfile.postgres` image (migration 0016 fails with `extension "pg_textsearch" is not available`)
- unwritable `FILESTOR_DATA_DIR` (preview cache, optional)

### Login page loads but auth flows fail

Check for:

- mismatched `APP_URL`, `BETTER_AUTH_URL`, and `NEXT_PUBLIC_API_URL`
- an app alias missing from `APP_TRUSTED_ORIGINS` on either the backend or frontend
- stale frontend build after changing `NEXT_PUBLIC_*` variables

### Google sign-in button is missing

Check for:

- both backend Google credentials are set
- backend restarted after changing env

### Google sign-in button is visible but login fails

Check for:

- both backend Google credentials are set
- the Google redirect URI matches the Better Auth callback URL exactly
- `/api/auth/*` on `BETTER_AUTH_URL` reaches the backend, and `APP_URL` proxies `/api/*` to it (the relayed callback returns through `APP_URL`)

### Search works poorly or returns nothing

Check for:

- roots were added successfully
- reindexing has been triggered for each root
- the backend can read the target filesystem paths
