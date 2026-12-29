# Direct downloads via Cloudflare Tunnel

Every Local Drive Agent sends its file downloads through a Cloudflare
Tunnel. Without one, every file your team downloads from an **agent root**
flows through the Filestor backend:

```
agent → Filestor backend → browser   (bytes counted twice on metered hosts)
```

If you self-host Filestor on a provider that bills outbound bandwidth
(e.g., Hetzner), large agent downloads add up. The **tunnel handoff**
moves those bytes off Filestor's network entirely:

```
agent → cloudflared → Cloudflare edge → browser
```

The Filestor backend still authorizes every request, but it only emits a
**302 redirect** to a 5-minute presigned URL. The bytes never touch your
backend.

Filestor requires a tunnel for every agent: you cannot add an agent without
a tunnel hostname. R2/S3
roots are unaffected; local-disk roots are no longer supported.

---

## Prerequisites

Set up the tunnel **before** you add the agent in Filestor. You need:

- A Cloudflare account with a domain you control (free tier is fine).
- `cloudflared` installed on the agent host.

---

## 1. Create a named tunnel on the agent host

```sh
cloudflared tunnel login
cloudflared tunnel create filestor-agent
```

The `create` command prints a UUID and writes a credentials file like
`~/.cloudflared/<uuid>.json`. Keep it.

---

## 2. Point a hostname at the tunnel

Pick a hostname under your domain — for example `agent-1.example.com`. It
must be a DNS name: raw IP addresses, ports and paths are refused.

```sh
cloudflared tunnel route dns filestor-agent agent-1.example.com
```

This creates a CNAME record in Cloudflare's DNS pointing at the tunnel.

---

## 3. Configure cloudflared to forward to the agent's local HTTP server

Create `~/.cloudflared/config.yml`:

```yaml
tunnel: <uuid-from-step-1>
credentials-file: /home/<you>/.cloudflared/<uuid>.json

ingress:
  - hostname: agent-1.example.com
    service: http://127.0.0.1:8443
  - service: http_status:404
```

The agent's HTTP server defaults to `127.0.0.1:8443` (loopback only — the
public side is reachable only through cloudflared).

---

## 4. Add the agent in Filestor

In Filestor: **Settings → Storage → Add storage → Local Drive Agent**.
Enter an **Agent name** and the **Cloudflare Tunnel hostname** from step 2,
then click **Generate enrollment token**.

Filestor creates the agent together with its tunnel and a signing key. A
blank or invalid hostname is refused and no agent is created. The card that
appears offers **Download installer** buttons; each installer has the
enrollment token, the hostname and the signing key built in.

---

## 5. Run the installer and start cloudflared

Run the installer on the agent host ([Linux guide](linux.md)). It enrolls
the agent and runs `filestor-agent configure-tunnel` with your hostname and
signing key before it installs the service, so there is nothing to paste.
It ends by reminding you to point cloudflared at `http://127.0.0.1:8443`.
Start the tunnel if it is not running yet:

```sh
cloudflared tunnel run filestor-agent
```

(If you've installed cloudflared as a service, restart that instead.)

---

## Verify it works

In **Enrolled agents**, the agent shows a **Direct downloads** badge.
Download any file from the agent root in the Filestor UI. Watch your
browser's network panel — the request to `/api/files/content?path=…`
returns **302** with a `Location` header pointing at your tunnel hostname.
The byte stream that follows comes from Cloudflare, not Filestor.

---

## How auth works

- Filestor authorizes the caller and checks root/path ACLs at `/api/files/content`.
- On success, it mints an HMAC-SHA256-signed URL using the per-agent
  signing key you pasted in step 5.
- The token carries the authorized root, file path, expiry (5 min), and agent ID.
  Every field is covered by the signature.
- Cloudflared forwards the request unchanged to the agent.
- The agent verifies the signature and expiry, then confines the file to the
  signed root through `os.Root`; that root must be inside its configured
  `--allowed-roots`.
- Range requests work natively (resumable downloads, video seeking).

---

## Agents without a tunnel

An agent added before the tunnel became required, or one whose tunnel was
disabled, shows a **No tunnel** badge. It keeps working, but its downloads
stream through the Filestor backend. To give it a tunnel, do steps 1–3 on
the agent host, then in **Enrolled agents** click **Tunnel** on the agent,
enter the hostname and click **Enable**. Copy the signing key (it is shown
exactly once) and configure it on the host:

```sh
filestor-agent configure-tunnel \
  --hostname agent-1.example.com \
  --key <paste-key-here>
systemctl --user restart filestor-agent
```

This writes the key to `~/.config/filestor-agent/config.json`.

---

## Rotate the key or change the hostname

Open **Tunnel** on the agent. **Rotate key** issues a new signing key for
the same hostname.

To change the hostname, route the new one to the tunnel first:

1. Point it at the tunnel:
   `cloudflared tunnel route dns filestor-agent agent-2.example.com`.
2. Change the `hostname` of the ingress rule in `~/.cloudflared/config.yml`
   to the new name and restart cloudflared.
3. In the Tunnel dialog, edit the hostname and click **Update**, which also
   issues a new key.
4. Run `filestor-agent configure-tunnel` with the new hostname and key on
   the agent host and restart the agent.

The new key takes effect in Filestor at once, so downloads from that agent
fail until you run `filestor-agent configure-tunnel` with the new key on the
host and restart the agent.

---

## Emergency fallback: disable the tunnel

**Disable…** in the Tunnel dialog is for emergencies only — for example when
the tunnel is down or its hostname is no longer under your control. It asks
you to confirm first. Once disabled:

- Downloads from the agent stream through the Filestor backend again, so
  their bandwidth goes back through the backend.
- The agent shows **No tunnel** until you enable a tunnel again, which
  issues a new key.
- The signing key is deleted from Filestor, but not from the agent host. If
  you suspect the key leaked, configure a new key on the host as well: the
  agent checks signatures with the key in its own config.

---

## Troubleshooting

**Browser shows a Cloudflare error page.** Cloudflared isn't running, or
its config doesn't ingress to `127.0.0.1:8443`. Check
`cloudflared tunnel info <name>` and the systemd/user-service logs.

**Generate enrollment token says the hostname is invalid.** Enter only the
DNS name (e.g. `agent-1.example.com`), without a port or path.

**401 "bad signature".** Mismatched signing key between Filestor and the
agent. Use **Rotate key** in the Tunnel dialog and configure the new key on
the agent host.

**401 "token expired".** The browser took longer than 5 minutes to follow
the redirect (rare). Reload the file viewer.

**403 "path not allowed".** The file must stay inside the signed Filestor root, which must itself be inside
the agent's allowed roots. Check the configured root and use relative in-root
symlinks; access to another allowed root does not authorize crossing into it.

**File viewer dialog fails with CORS errors.** Cloudflared can be
configured to allow your Filestor origin via response headers. Direct
downloads work without CORS.
