---
order: 55
path: /docs/cookbook/api/check-your-agents
navTitle: Check Your Agents
title: Check your agents
description: List the workspace's Filestor agents with their status and version, and alert when one goes offline.
---

A Filestor agent serves a folder on one of your machines as a storage root. This page checks on them from a script: which agents the workspace has, whether each is connected, and which version it runs, for example in a monitor that alerts when an agent goes offline. In the app, agents are in **Settings → Storage**, under **Add storage** → **Local Drive Agent**, in the list **Enrolled agents**.

## Decide first

**Reading only.** A token can list agents with `agents:read`, which any member's token can have. Creating or deleting an agent and changing its tunnel need `agents:manage`, which can't be given to tokens yet: the token form shows **Manage storage agents** as **Not available on this server version**. Do those in the app, as in the User Guide's [Install on Linux](/docs/agents/linux) and [Direct downloads via Tunnel](/docs/agents/tunnel).

**What the status means.** The list reports each agent's state in fields; the app turns them into one word:

| `hasPendingEnrollment` | `online` | App shows | Meaning |
| --- | --- | --- | --- |
| `true` | any | **Pending enrollment** | The agent was created but hasn't enrolled with its enrollment token yet |
| `false` | `true` | **Online** | Connected now; its roots work |
| `false` | `false` | **Offline** | Not connected; the files on its roots can't be read until it reconnects. `lastSeenAt` says since when |

**Where updates come from.** An agent reports the version, operating system and architecture it runs, and its own update settings (`reportedUpdateChannel`, `reportedAutoUpdate`), which are set on the machine, not through the API. `lastUpdateCheckAt` and `lastUpdateAppliedAt` say when it last checked for an update and last installed one.

## Before you start

- A token with `agents:read`, plus `roots:read` for step 3. See [Create an API token](/docs/cookbook/api/create-a-token).
- Any role in the workspace.
- An active subscription: while it has lapsed, the list answers `402 SUBSCRIPTION_REQUIRED`.
- `curl` and `jq`.

## Steps

1. **List the agents.**

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/agents" > agents.json
   jq . agents.json
   ```

   A successful answer is `HTTP 200` with every [Agent](/docs/api/agents#object-agent) in the workspace. Timestamps are milliseconds since the Unix epoch:

   ```json
   [
     {
       "id": "…",
       "organizationId": "…",
       "name": "Studio NAS",
       "online": true,
       "hasPendingEnrollment": false,
       "tunnelHostname": "agent-1.example.com",
       "createdAt": 1762100000000,
       "lastSeenAt": 1764066650000,
       "revokedAt": null,
       "currentVersion": "1.8.2",
       "currentOs": "linux",
       "currentArch": "amd64",
       "reportedUpdateChannel": "stable",
       "reportedAutoUpdate": true,
       "lastUpdateCheckAt": 1764050000000,
       "lastUpdateAppliedAt": 1763600000000
     }
   ]
   ```

   `tunnelHostname` is `null` when the agent's tunnel is off; the app then flags it, because downloads go through Filestor instead of straight from the machine.

2. **Summarize them.** One line per agent with its status as the app words it, version and last contact:

   ```sh
   jq -r '.[]
     | [ .name,
         (if .hasPendingEnrollment then "Pending enrollment" elif .online then "Online" else "Offline" end),
         ((.currentVersion // "?") + " " + (.currentOs // "?") + "/" + (.currentArch // "?")),
         (if .lastSeenAt then (.lastSeenAt / 1000 | floor | todate) else "never" end),
         (.tunnelHostname // "no tunnel") ]
     | @tsv' agents.json
   ```

3. **Alert on offline agents.** This lists enrolled agents that aren't connected, with the roots they serve, and exits with status 1 if there are any, for a cron job or CI step:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/roots" > roots.json
   jq -r --slurpfile roots roots.json '.[]
     | select(.hasPendingEnrollment == false and .online == false)
     | . as $agent
     | "OFFLINE: \(.name), last seen \(if .lastSeenAt then (.lastSeenAt / 1000 | floor | todate) else "never" end), roots: \([$roots[0][] | select(.agentId == $agent.id) | .name] | join(", "))"' agents.json
   jq -e 'all(.[]; .hasPendingEnrollment or .online)' agents.json > /dev/null
   ```

   A root served by an agent has `"provider": "agent"` and that agent's ID in `agentId` ([List roots](/docs/api/storage#list-roots)).

## Check that it worked

The names and statuses match **Settings → Storage** → **Local Drive Agent** → **Enrolled agents**. Run step 3 while an agent's machine is off: it's listed as offline with its roots, and the last command exits with status 1.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `[]` | The workspace has no agents | Add one in the app: [Install on Linux](/docs/agents/linux) |
| `402 SUBSCRIPTION_REQUIRED` | The workspace's subscription has lapsed | Fix billing: [Check billing and the subscription](/docs/cookbook/api/check-billing) |
| `403 INSUFFICIENT_SCOPE` | The token lacks `agents:read` (or `roots:read` for step 3) | Create a token with it |
| An agent stays **Offline** | The agent isn't running or can't reach Filestor | See [Troubleshooting](/docs/troubleshooting) and [Install on Linux](/docs/agents/linux) |

## Next

- [API reference: Agents](/docs/api/agents)
- User Guide: [Connect storage](/docs/storage)
