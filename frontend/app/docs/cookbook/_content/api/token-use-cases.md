---
order: 3
path: /docs/cookbook/api/token-use-cases
navTitle: Token Use Cases
title: Token use cases
description: Pick the permissions for a token from what the automation does, with the role each needs.
---

Each row is a common automation and the permissions its token needs. Give a token only what its job needs: a leaked token can do exactly what its permissions and your role allow, nothing more. How to create the token is on [Create an API token](/docs/cookbook/api/create-a-token).

## Decide first

**One token per job.** A CI job, a coding agent and a nightly backup each get their own token. You can then revoke one without breaking the others, and its name tells you where it runs.

**Your role is the ceiling.** The **Minimum role** column is the lowest workspace role that can give a token those permissions. The token keeps checking your role on every request: if you're demoted, it loses what the new role can't do.

**Workspace or account.** Every permission below acts on the token's one workspace, except those starting `account:`, which act on your own account and need **account-wide permissions** turned on in the form.

## Before you start

- Your role in the workspace: see it in **Settings → Organization**, or with `GET /api/principal` once you have any token ([Create an API token](/docs/cookbook/api/create-a-token), step 6).

## Steps

1. **Find the automation** in the tables below.
2. **Create a token** with exactly those permissions: [Create an API token](/docs/cookbook/api/create-a-token). Choose a matching **Template** or open **Customize permissions**.

### Issues and workspace access

Each template in this table includes `roots:read`. Notes use file permissions. For private instructions, select **Read your agent context** separately.

| Automation | Additional permissions | Minimum role | Template |
| --- | --- | --- | --- |
| Report across notes, files, issues and boards | `files:read`, `issues:read`, `boards:read` | Viewer | **Workspace read-only** |
| Work on workspace issues | `issues:read`, `issues:write` | Editor | **Issues agent** |
| Work on and link workspace issues and board issues | `issues:read`, `issues:write`, `boards:read`, `boards:write` | Editor | **Issues and boards** |
| Work across all four areas, including file deletion | `files:read`, `files:write`, `issues:read`, `issues:write`, `boards:read`, `boards:write` | Editor | **Workspace agent** |

### Boards

| Automation | Permissions | Minimum role | Template |
| --- | --- | --- | --- |
| A coding agent that reads issues, moves them, comments and attaches screenshots | `boards:read`, `boards:write` (plus `roots:read`) | Editor | **Board agent** |
| A dashboard or report that only reads boards | `boards:read` | Viewer | |
| A CI job that files issues when a build fails | `boards:read`, `boards:write` (plus `roots:read`) | Editor | **Board agent** |
| A script that creates and archives boards, edits states or inspects linked GitHub repositories | `boards:read`, `boards:write`, `boards:manage` (plus `roots:read`) | Admin | **Board manager** |

### Files and storage

| Automation | Permissions | Minimum role | Template |
| --- | --- | --- | --- |
| A backup that lists and downloads files | `roots:read`, `files:read` | Viewer | **Files read-only** |
| A sync job that uploads, renames, moves and deletes files | `roots:read`, `files:read`, `files:write` | Editor | **Files read and write** |
| A job that shares files by link | `files:read`, `shares:create`, `shares:read` | Editor | |
| A cleanup that revokes old share links | `shares:read`, `links:revoke` | Viewer | |
| A script that connects buckets as storage roots | `roots:read`, `roots:manage` | Admin | |
| A job that rebuilds a root's search index | `search:reindex` | Admin | |

### Workspace and billing

| Automation | Permissions | Minimum role | Template |
| --- | --- | --- | --- |
| A directory sync that reads members and invitations | `members:read`, `invitations:read` | Viewer | |
| An onboarding script that invites people and adds them to groups | `invitations:manage`, `groups:read`, `groups:manage` | Admin | |
| An audit log export | `audit:read` | Admin | |
| A billing monitor | `billing:read` | Admin | |

### Your own account

| Automation | Permissions | Minimum role |
| --- | --- | --- |
| A script that lists your tokens and revokes stale ones | `account:tokens:read`, `account:tokens:revoke` | Any |
| A script that signs out your other sessions | `account:sessions:read`, `account:sessions:revoke` | Any |
| A publishing script that sets your handle, template or custom domain | `account:publishing:read`, `account:publishing:manage` | Any |

## Check that it worked

`GET /api/principal` lists the token's permissions under `authentication.scopes`:

```sh
curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/principal" | jq '.authentication.scopes'
```

The list matches the row you chose.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| A permission is greyed out in the form with **Your workspace role does not allow this permission** | Your role is below the row's minimum | Ask an admin or owner to create the token, or to change your role |
| `403 INSUFFICIENT_SCOPE` on a call | The token is missing a permission the call needs | Each endpoint in the [API reference](/docs/api) names its permission; create a token that has it |
| `403 FORBIDDEN` or `BOARD_FORBIDDEN` | The token has the permission, but your role no longer allows the action | Check your role with `GET /api/principal` |

## Next

- [Create an API token](/docs/cookbook/api/create-a-token)
- [API reference](/docs/api): every endpoint and the permission it needs.
