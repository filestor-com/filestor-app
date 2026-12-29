# filestor-agent

A small Go binary that runs on a customer's machine and lets a remote Filestor
server browse, read, and write a configured set of local directories — all
over an outbound WebSocket. No inbound port forwarding required.

The Filestor agent is covered by the [Sustainable Use License v1.0](../LICENSE.md).

The agent updates itself on a schedule (hourly by default, with jitter). Each
release is signed with an ed25519 key controlled by the operator; the agent
verifies the signature against the public key baked into its own binary at
build time.

The agent accepts upload bodies of up to 32 MiB. The server can impose
a smaller limit. Older agents using the WebSocket library’s default
message limit can disconnect on uploads larger than 32 KiB. Update those
agents before relying on larger uploads.

## Layout

```
agent/
  cmd/filestor-agent/         the customer-facing agent binary
  cmd/filestor-release-sign/  CLI used by operators to sign + publish releases
  internal/updater/           self-update logic (scheduler + verify + swap)
  internal/agentapi/          redirect-refusing client for credential-bearing requests
```

## Build the agent

Use Go 1.26 or later. From the repository root, run the following commands.

```bash
cd agent
go build -o filestor-agent ./cmd/filestor-agent
```

This binary has no update key. For signed updates and the browser installer,
create your own signing key and build the release binaries below.

## One-time setup

From `agent/`, create a signing key outside the checkout. Keep the private key
in a secrets manager. Copy only the printed public key into a new
`agent/release-public-keys.txt` file, one key per line.

```bash
go run ./cmd/filestor-release-sign keygen --out "$HOME/filestor-release.key"
```

Give the frontend the same key(s) as `NEXT_PUBLIC_AGENT_RELEASE_PUBLIC_KEYS` (a
build-time setting). The enrollment card verifies each release's signed
envelope with them before it offers an installer, and the installer refuses a
download whose SHA-256 differs from the signed one; without the setting no
installer is offered.

## Cutting a release

Run these commands from the repository root. Use a public HTTPS host for
the binaries. The agent rejects downloads from private or loopback addresses,
including redirects to those addresses.

```
scripts/agent-release-build.sh 1.4.0          # from the repository root: agent/dist
cd agent
go run ./cmd/filestor-release-sign manifest \
  --key "$HOME/filestor-release.key" --public-keys release-public-keys.txt \
  --dist dist --version 1.4.0 --channel stable \
  --base-url https://releases.example.com/filestor-agent/1.4.0 \
  --out dist/manifest.json                      # add --mandatory for a mandatory release
```

Upload the six binaries to the base URL, then import the manifest in the admin panel. To
sign a single binary, `filestor-release-sign sign` prints one row's values.
The signature covers the version, OS, arch, channel, URL, binary SHA-256 and
mandatory flag, and agents refuse a release if any published value differs,
if it is not newer than their running version, or if it is signed for another
OS, arch or channel. To change any value, re-sign and publish again. The UI
offers only the `stable` and `beta` channels; for any other channel, publish
with `POST /api/agent-releases` (same fields). Agents follow a channel only
when their own `config.json` names it (`--update-channel` at enrollment).

Tip: mark a release `mandatory` to force-apply it even on agents that have
auto-update toggled off.

## Customer install — one-time enrollment

Every agent needs a Cloudflare Tunnel so its downloads skip the Filestor
backend. Set up cloudflared on the host first ([tunnel guide](../docs/agents/tunnel.md)).

1. Operator opens **Settings → Storage → Add storage → Local Drive Agent**,
   enters the agent name and the tunnel hostname, and clicks **Generate
   enrollment token**. The generated installer does the steps below itself;
   to do them by hand, copy the token, tunnel hostname and signing key from
   the installer.
2. Customer downloads the OS-appropriate agent binary, then runs:

```
./filestor-agent enroll \
  --server wss://api.filestor.example.com/agent \
  --token <token-from-ui> \
  --allowed-roots /home/customer/Documents,/home/customer/Pictures \
  --update-channel stable \
  --auto-update=true
```

This writes `~/.config/filestor-agent/config.json`. Then configure the tunnel
handoff, which starts the agent's local download server on `127.0.0.1:8443`
for cloudflared to forward to:

```
./filestor-agent configure-tunnel \
  --hostname agent-1.example.com \
  --key <signing-key-from-the-installer>
```

`--update-channel` (default `stable`) and `--auto-update` (default `true`) set
the agent's **own** update policy. They are stored in `config.json` as
`updateChannel` and `autoUpdate`, and the server cannot change them. The agent
only installs releases signed for its channel. With auto-update off it installs
only releases the operator signed as mandatory. To change either value later,
edit `config.json` on the host and restart the agent; the admin UI shows what
the agent reports.

## Run

```
./filestor-agent run
```

Reconnects on disconnect with exponential backoff. The agent only ever serves
files under the `--allowed-roots` you supplied during enrollment — the server
cannot ask for anything outside them.

The updater runs in the background and:
- Polls `/api/agent-releases/latest` every hour ± 5 min jitter.
- Asks for the newest release on its own `updateChannel`. If that release is
  newer *and* (its own `autoUpdate` is on OR the signed release is mandatory),
  verifies the signed release envelope, downloads the binary, checks its
  sha256, atomically replaces itself, and re-execs.
- On Windows, moves the old binary to `.exe.old` then relaunches.
- The channel and auto-update setting come only from the agent's own
  `config.json`. The Filestor UI displays them read-only.

## Security

- Only the operator with the **ed25519 private key** can publish updates that
  agents will accept.
- The agent verifies the signed release envelope against its bundled public
  key before downloading, then checks the downloaded bytes against the signed
  SHA-256. The backend stores and serves the envelope fields but does not
  verify the signature; the agent enforces it even against a compromised backend.
- All releases must be served over `https://`. The download follows
  redirects only to `https://` URLs, same-host or cross-host (GitHub Release
  assets redirect to another host), up to Go's limit of 10 requests.
- Each release's SHA-256 is bound by the envelope signature; the byte hash is
  checked after download, following envelope verification.
- The agent only ever serves files under its `--allowed-roots`. A compromised
  backend cannot ask for `/etc/shadow`.
- Every file request names the Filestor root it was authorized against, and
  the agent confines the operation to that root through Go's `os.Root`.
  Paths are resolved relative to an open directory handle, and any symlink
  or `..` that would leave the root is refused. A symlink in one root that
  points into another root is therefore not followed, even when both roots
  are allowed, and swapping a path component for a symlink mid-request
  cannot escape. Relative symlinks that stay inside the root still work.
  Absolute symlink targets are never followed, even ones that point back
  inside the root, so make links inside a shared folder relative.
- Manifest, ack, and WebSocket ticket endpoints authenticate with
  `X-Agent-Id` / `X-Agent-Secret` headers. The WebSocket itself connects
  with a short-lived ticket so the long-lived secret doesn't land in CDN /
  proxy access logs.
- Credential-bearing requests (enrollment, WebSocket ticket, manifest and
  ack) never follow redirects, so the secret and the enrollment token are
  only ever sent to the URL derived from `--server`, never to another host,
  path or plain-HTTP URL. Point `--server` at the backend's final URL; a
  redirect on these endpoints fails the request.
- `--server` must be `wss://`. The agent derives every credential-bearing
  URL (`https://`) and the file-carrying WebSocket from it, so `enroll`,
  `run` and the ticket request refuse a `ws://` server unless its host is
  `localhost` or a loopback IP (local development), and refuse userinfo, a
  query or a fragment. An existing config naming a plaintext server stops
  `run` with an error. Re-enroll with a `wss://` server.

### Key rotation

`publicKeyBase64` accepts a **comma-separated** list of base64 keys. The agent
accepts a release whose signature verifies against ANY of the listed keys.
Rotation flow:

1. Generate a new keypair.
2. Add `<NEW>` to `release-public-keys.txt` (the build embeds both, as
   `publicKeyBase64=<OLD>,<NEW>`) and to the frontend's
   `NEXT_PUBLIC_AGENT_RELEASE_PUBLIC_KEYS`, then release a transitional
   version, still signed with the OLD key, and roll it out to the fleet.
3. Once every agent is on the transitional version (check `current_version`
   on the dashboard), start signing with the NEW private key.
4. After confidence, ship a follow-up agent build with only `<NEW>` and
   retire the old key.

## Auto-update control — operator vs customer

Each agent host owns `autoUpdate` and `updateChannel` in its `config.json`.
Set them at enrollment with `--auto-update` and `--update-channel`, or edit
the file on that host. The Filestor UI displays the reported settings only;
the server cannot change them.

A release marked `mandatory` in the publish form **overrides** the
local `autoUpdate` setting for every agent on the matching channel + OS + arch.
Use this only for security pushes; a bad mandatory release can brick the
fleet without per-agent off-switch.

## Rollback

On POSIX, before exec'ing into the new binary, the updater keeps the old
binary at `<exe>.bak` (hard-link, or copy if the FS doesn't support hard
links). If the new binary fails to start, an operator can roll back manually
via the customer's service manager:

```
mv filestor-agent.bak filestor-agent
systemctl restart filestor-agent   # or launchctl / Windows equivalent
```

On Windows the previous binary is also kept as `<exe>.bak` — Windows can't
rename-over a running EXE so the swap path moves it out of the way first.

## Configuration

`~/.config/filestor-agent/config.json` after enrollment:

```json
{
  "agentId": "uuid",
  "agentSecret": "long-lived random",
  "server": "wss://api.filestor.example.com/agent",
  "allowedRoots": [
    "/home/customer/Documents",
    "/home/customer/Pictures"
  ]
}
```
