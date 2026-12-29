# Install the Filestor agent on Linux

Get your local files into Filestor in three steps. The installer does the
download, SHA-256 checksum check, enrollment, tunnel setup, and service setup
for you — you just paste one command.

> Heads up: when prompted, you'll need to enter your sudo password **once**
> so the agent can survive logout. If you skip it the agent still works,
> it just stops when you log out.

---

## Before you start

Every Local Drive Agent needs a Cloudflare Tunnel, so its file downloads skip
the Filestor backend. Create the tunnel, point a hostname at it, and configure
cloudflared on the Linux machine first: steps 1–3 of the
[tunnel guide](tunnel.md). You need the hostname (e.g. `agent-1.example.com`)
in the next step.

---

## 1. Generate your install command

In Filestor: **Settings → Storage → Add storage → Local Drive Agent**. Enter
an **Agent name** and the **Cloudflare Tunnel hostname**, then click
**Generate enrollment token**.

A card appears with **Download installer** buttons. Click the one for your
Linux CPU:

- **Linux (x86_64)** for most Intel/AMD machines
- **Linux (arm64)** for Raspberry Pi 4/5, ARM-based servers, AWS Graviton

You'll get a small file named `filestor-agent-install.sh`.

---

## 2. Run it on your Linux machine

```sh
sh ~/Downloads/filestor-agent-install.sh
```

The script will:

- Download the agent binary into `~/.local/bin/`
- Verify the SHA-256 hash
- Enroll automatically with the token baked into the script
- Configure the Cloudflare Tunnel handoff with the hostname and signing key
  baked into the script
- Install a **user systemd service** that auto-starts on boot and restarts
  on failure
- Print logs/status commands when it's done, and remind you to point
  cloudflared at `http://127.0.0.1:8443`

If your distro uses systemd (basically every modern desktop and server
Linux), the agent is now running in the background. You can close the
terminal.

If your distro doesn't have systemd, the script falls back to running the
agent in the foreground — leave the window open or use your own service
manager.

The installer does not start cloudflared. Start the tunnel now, or restart
your cloudflared service if you installed one (step 5 of the
[tunnel guide](tunnel.md#5-run-the-installer-and-start-cloudflared)). Until it
runs, the agent shows as online but downloads from it fail.

```sh
cloudflared tunnel run filestor-agent
```

---

## 3. Verify in Filestor

In **Settings → Storage → Add storage → Local Drive Agent**, under
**Enrolled agents**, the agent flips from "Pending enrollment" to **Online**
within a second, with a version badge like `v1.2.3 linux/amd64` and a
**Direct downloads** badge for its tunnel.

Click **Attach as root** on that row, give the root a name (e.g.
`Alice's Documents`), and enter the path on your machine (e.g.
`/home/alice/Documents`). It now shows up as a volume under **Files** in the
sidebar, with its **Online** or **Offline** status.

Done.

---

## Common questions

**The agent installs into `~/Documents` by default. How do I change that?**

The installer hardcodes `--allowed-roots "$HOME/Documents"`. If you want to
expose a different folder, edit the line near the top of the downloaded
script (`ALLOWED_ROOTS="..."`) before running it — comma-separate multiple
paths.

**How do I check it's running?**

```sh
systemctl --user status filestor-agent
journalctl --user -u filestor-agent -f
```

**How do I uninstall?**

```sh
systemctl --user disable --now filestor-agent
rm ~/.config/systemd/user/filestor-agent.service
rm ~/.local/bin/filestor-agent ~/.local/bin/filestor-agent.bak
rm -rf ~/.config/filestor-agent
```

Then remove the agent from **Settings → Storage → Add storage → Local Drive
Agent** in Filestor.

**The agent shows as Offline after I rebooted.**

Most likely `loginctl enable-linger` wasn't enabled — that requires sudo
and the installer skips it if sudo isn't available. Run it once:

```sh
sudo loginctl enable-linger "$USER"
systemctl --user restart filestor-agent
```

**The agent shows a "No tunnel" badge.**

Its downloads stream through the Filestor backend. This happens for an agent
added before the tunnel was required, or after an admin disabled its tunnel in
an emergency. See [Agents without a tunnel](tunnel.md#agents-without-a-tunnel).

**The status says "Pending enrollment" forever.**

You generated a token but never ran the installer on a machine, or the
installer was run with a stale token (each token works once). Generate a
new token and re-run the installer.

---

## Advanced: manual install

If you'd rather not run a generated shell script, you can do everything
yourself. The **Show enrollment token (for advanced setups)** disclosure on
the card shows the enrollment token. The binary's URL and SHA-256, the server
URL, and the tunnel hostname and signing key are all in the downloaded
installer — open it in a text editor and copy them from there (the signing
key is not shown anywhere else). Then:

```sh
curl -fsSL -o filestor-agent <url>
echo "<sha256>  filestor-agent" | sha256sum -c -
chmod +x filestor-agent
./filestor-agent enroll --server <ws-url> --token <token> --allowed-roots ~/Documents
./filestor-agent configure-tunnel --hostname <tunnel-hostname> --key <signing-key>
./filestor-agent run    # or wire it into systemd yourself
```

Reference: agent flags are `--server`, `--token`, `--allowed-roots`,
`--config`, `--update-interval`. Config file lives at
`~/.config/filestor-agent/config.json` (mode 0600).

The generated installer verifies the checksum supplied by Filestor. The running
agent separately verifies signed release envelopes for self-updates; see the
[agent security contract](../../agent/README.md#security).
