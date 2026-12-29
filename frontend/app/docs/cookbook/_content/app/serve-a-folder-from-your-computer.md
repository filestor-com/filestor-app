---
order: 30
path: /docs/cookbook/app/serve-a-folder-from-your-computer
navTitle: Serve a Folder from Your Computer
title: Serve a folder from your computer
description: Run the Filestor agent with a Cloudflare Tunnel on the machine that has the files, and add one of its folders to the workspace as a storage root.
---

Browse and download files that live on your own machine, without copying them to a bucket. The Filestor agent runs on that machine, and a Cloudflare Tunnel carries its downloads straight to the browser. In the app this is **Settings → Storage**, card **Add storage**, **Local Drive Agent**. This page is the whole job in order; the [Linux agent guide](/docs/agents/linux) and the [tunnel guide](/docs/agents/tunnel) own the detailed steps it points to.

## Decide first

**An agent root or a bucket.** The files stay on your machine and are reachable only while it's on and the agent runs. Some features need storage Filestor can serve on its own:

| | Agent root | R2 or S3 root |
| --- | --- | --- |
| Browse, preview, upload and download | Yes, while the machine is online | Yes |
| Public share links and published notes | No | Yes |
| Version history | No | S3 only |
| Board data | No | R2 only |

If you need any of those, [connect an R2 bucket](/docs/cookbook/app/connect-an-r2-bucket) instead.

**Which folders the agent may serve.** The agent only serves folders under its allowed roots, which the installer sets to `~/Documents` unless you change it before running it. Filestor doesn't check this when you add the root: a root outside the allowed roots is added, then fails when someone opens it. Decide now which folders to allow.

**The tunnel hostname.** Every agent needs a Cloudflare Tunnel and a hostname under a domain you control on Cloudflare, such as `agent-1.example.com`. It must be a DNS name: not an IP address, and no port or path.

## Before you start

- The **admin** or **owner** role in the workspace.
- A Linux machine with the files, where you can run commands, with `systemd` if the agent should keep running after you log out. For the other platforms, the installer card offers macOS and Windows installers too.
- A Cloudflare account with a domain, and `cloudflared` installed on the machine.

## Steps

1. **Set up the tunnel.** On the machine, create the tunnel, point your hostname at it and configure `cloudflared` to forward to `http://127.0.0.1:8443`: steps 1 to 3 of [Direct downloads via Cloudflare Tunnel](/docs/agents/tunnel). Don't start the tunnel yet.

2. **Add the agent in Filestor.** Open **Settings → Storage**, and under **Add storage** choose **Local Drive Agent**. Enter an **Agent name**, such as `Ada's workstation`, and the **Cloudflare Tunnel hostname** from step 1, then choose **Generate enrollment token**. The agent appears under **Enrolled agents** as **Pending enrollment**, and a card **Enrollment ready — send the customer this installer** appears.

3. **Download the installer.** On the card, choose **Download installer · Linux (x86_64)**, or **Linux (arm64)** for a Raspberry Pi or other ARM machine. You get `filestor-agent-install.sh`, with the enrollment token, tunnel hostname and signing key built in. The token works once; keep the file private until you've run it.

4. **Choose the allowed folders.** Open the script in a text editor and change `ALLOWED_ROOTS="$HOME/Documents"` near the top to the folders you decided on, separated by commas.

5. **Run the installer and start the tunnel.** On the machine:

   ```sh
   sh ~/Downloads/filestor-agent-install.sh
   cloudflared tunnel run filestor-agent
   ```

   The installer verifies and installs the agent, enrolls it, configures the tunnel handoff and installs a service that starts at boot. It may ask for your `sudo` password once so the agent keeps running after you log out. If you run `cloudflared` as a service, restart that service instead of the second command. What the installer does, and how to install by hand, is on [Install the Filestor agent on Linux](/docs/agents/linux).

6. **Wait for it to come online.** Under **Enrolled agents**, the agent changes from **Pending enrollment** to **Online**, with its version (such as `v1.2.3 linux/amd64`) and a **Direct downloads** badge.

7. **Add the folder as a root.** On the agent's row, choose **Attach as root**. Enter a **Root name**, the folder's full path in **Root path on agent (absolute)**, such as `/home/ada/Documents/Projects`, and choose **Attach**. The path must be one of the allowed folders or inside one.

## Check that it worked

- The root shows up under **Files** in the sidebar with **● Online** beside it.
- Open it: its folders and files are listed.
- Download a file. With the tunnel working, the download comes from your tunnel hostname, not from Filestor; the [tunnel guide](/docs/agents/tunnel) shows how to confirm that in the browser.

## If something goes wrong

| What you see | What it means | What to do |
| --- | --- | --- |
| **Tunnel hostname is required — Filestor routes downloads through Cloudflare Tunnel.** | The hostname is empty | Set up the tunnel first (step 1) and enter its hostname |
| **Tunnel hostname must be a valid DNS name like agent-1.example.com** | You entered an IP address, port or path | Enter only the hostname |
| **No agent builds published yet.** instead of **Download installer** buttons | Your Filestor server has no agent build published yet | Ask your Filestor server's operator to publish one. Then choose **Check again** on the card. If you left the page in the meantime, **Remove** the pending agent and start from step 2 again. |
| **Pending enrollment** doesn't change | The installer hasn't run, or failed before enrolling | Run it again and read its output. A used token doesn't work again: **Remove** the agent and start from step 2 for a fresh one. |
| **Offline** after a reboot | The agent didn't start without you logged in | See "The agent shows as Offline after I rebooted" in the [Linux agent guide](/docs/agents/linux) |
| **Online**, but downloads fail | `cloudflared` isn't running, or doesn't forward to `127.0.0.1:8443` | Start it, and check the tunnel's `config.yml` |
| **No tunnel** badge | The agent has no tunnel, so its downloads go through Filestor | Choose **Tunnel** on its row; see [the tunnel guide](/docs/agents/tunnel) |
| **Root path must be an absolute path on the agent (e.g. /home/customer/Documents).** | The path doesn't start with `/` | Enter the full path |
| **Storage root operation failed. Check the root settings and credentials.** | Filestor refused the root, for example a path with `..` or an agent still enrolling | Wait for **Online** and check the path |
| The root is added but opening it fails | The folder isn't inside the agent's allowed roots | Remove the root and attach a folder that is, or change the allowed roots on the machine and reinstall |

**Removing the agent** (**Remove** on its row) happens at once, without asking, and removes every root attached to it. Your files on the machine aren't touched.

## Next

- [Set up a team workspace](/docs/cookbook/app/set-up-a-team-workspace) to decide who can read the new root.
- [Direct downloads via Cloudflare Tunnel](/docs/agents/tunnel) to rotate the tunnel's key or change its hostname.
