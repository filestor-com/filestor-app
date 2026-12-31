---
order: 2
path: /docs/cookbook/api/create-a-token
navTitle: Create a Token
title: Create an API token
description: Create a personal API token in Filestor, set it up in your shell, check what it can do, and revoke it when you no longer need it.
---

Create the token every API recipe uses, set the two shell exports the recipes rely on, and confirm the token works. In the app this is **Settings → API Tokens**.

## Decide first

**Which workspace.** A token works in one workspace: the one you pick when you create it. Its workspace permissions (files, boards, sharing, members and so on) reach only that workspace. To automate two workspaces, create a token in each.

**Which permissions.** Choose the fewest the job needs. A token can never do more than your role in the workspace allows, and if your role changes, the token's reach changes with it.

| Your role | You can give a token |
| --- | --- |
| Viewer | Read permissions, such as `boards:read`, `files:read` and `members:read` |
| Editor | Also writing files, creating share links and working on board issues: `files:write`, `shares:create`, `boards:write` |
| Admin | Also management permissions, such as `boards:manage`, `groups:manage`, `audit:read` and `billing:manage` |
| Owner | Also `workspace:plan:manage` |

Choose a **Template** for the job. Every template includes `roots:read` to list storage volumes. Notes use file permissions.

| Template | Permissions in addition to `roots:read` |
| --- | --- |
| **Files read-only** (default) | `files:read` |
| **Files read and write** | `files:read`, `files:write` |
| **Issues agent** | `issues:read`, `issues:write` |
| **Board agent** | `boards:read`, `boards:write` |
| **Issues and boards** | `issues:read`, `issues:write`, `boards:read`, `boards:write` |
| **Workspace read-only** | `files:read`, `issues:read`, `boards:read` |
| **Workspace agent** | `files:read`, `files:write`, `issues:read`, `issues:write`, `boards:read`, `boards:write` |
| **Board manager** | `boards:read`, `boards:write`, `boards:manage` |

**Files read and write** and **Workspace agent** allow deleting files and notes. To change individual grants, open **Customize permissions**. Choosing a different template replaces those edits. The **Read your agent context** checkbox stays separate and starts off. Enable it only if the agent should receive [your instructions](/docs/agents/your-context).

For a shared agent, select **Read team context** (`context:team:read`) and leave personal context off. [Team Context](/docs/agents/team-context) is required for Notes, Files, Issues and Boards when the workspace owner enables that policy. Review both grants before confirming. Changing workspaces clears your choices.

For other jobs, see [Token use cases](/docs/cookbook/api/token-use-cases).

**Account-wide permissions.** A few permissions act on your account beyond the workspace: your sessions, workspace memberships, publishing profile and tokens. They're off until you enable them under **Customize permissions**, which warns you. Leave them off unless the job needs them.

**How long it lasts.** 30 days by default, or a date you choose up to 90 days away. A token that expires stops working; create a new one rather than extending it.

## Before you start

- A Filestor account and membership in the workspace the token will work in.
- Your password, Google account or two-factor code: creating a token asks you to verify again.
- `curl` and `jq` on the machine that will use the token.

## Steps

1. **Open the form.** In Filestor, open **Settings → API Tokens** and choose **New token preview**.

2. **Fill it in.** Pick the workspace under **Choose a workspace**, give the token a **Token name** (up to 80 characters) that says where it's used, such as `ci-boards`, choose a template, and set the **Expiry**. Choose **Review selection**.

3. **Verify and create.** Check the summary, choose **Continue to verification**, verify with your password, Google or two-factor code, then **Create token**.

4. **Copy it.** The **Token created** dialog shows the token once, under **Your API token**. Choose **Copy token** and store it where your script, CI or agent reads secrets. It can't be shown again.

5. **Set the exports.** Every API recipe uses these two:

   ```sh
   export FILESTOR_BASE_URL=https://app.filestor.com
   export FILESTOR_API_TOKEN='<your token>'
   ```

   In CI, store the token as a secret and export it from there instead of pasting it. The [`filestor` command-line tool](/docs/api/cli) reads the same two variables.

6. **Check the token.** `GET /api/principal` needs no permission and says who the token acts as:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/principal"
   ```

   A successful answer is `HTTP 200` with the token's user, its permissions and expiry, and the workspace with your role there:

   ```json
   {
     "user": { "id": "…", "name": "Ada" },
     "authentication": { "kind": "apiToken", "id": "…", "scopes": ["boards:read", "boards:write", "roots:read"], "expiresAt": "2026-12-25T09:14:02.118Z" },
     "organization": { "id": "…", "memberId": "…", "role": "editor", "recognizedRole": "editor" }
   }
   ```

## Check that it worked

The token shows up in **Settings → API Tokens** with its workspace, permissions and expiry. From a script, `GET /api/token/self` returns the same metadata. **Last recorded use** (`lastUsedAt`) fills in after the token's first allowed request and is updated at most once a minute.

```sh
curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/token/self" \
  | jq '{ name, scopes, expiresAt }'
```

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `401 INVALID_API_TOKEN` | The token is malformed, unknown, expired or revoked, or you left the workspace | Check the export has the whole token; create a new one if it expired |
| `403 INSUFFICIENT_SCOPE` | The token doesn't have the permission the call needs | Create a token with it; permissions can't be added to an existing token |
| `403 FORBIDDEN` or `BOARD_FORBIDDEN` | Your role doesn't allow the action right now | Ask a workspace admin; the token follows your current role |
| `403 AUTH_METHOD_NOT_ALLOWED` | The route doesn't accept tokens, or doesn't exist | Check the path against the [API reference](/docs/api); some actions are app-only |
| `402 SUBSCRIPTION_REQUIRED` | The workspace's subscription has lapsed | Fix billing; reading who you are and managing tokens still work |
| `400 MIXED_CREDENTIALS` | The request also sent a Filestor session cookie | Send only the token |

**Revoke a token** that leaked or that you no longer need. In the app, open **Settings → API Tokens**, choose **Revoke token** on its row, and confirm. From a script, a token can revoke itself:

```sh
curl -sS -X DELETE -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/token/self"
```

A revoked token answers `401 INVALID_API_TOKEN` from then on.

## Next

- [Token use cases](/docs/cookbook/api/token-use-cases): the permissions for common automations.
- [Using the API](/docs/api): errors, idempotency keys, revisions and pagination.
