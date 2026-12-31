---
order: 10
path: /docs/cookbook/api/create-a-board
navTitle: Create a Board
title: Create a board, find it, archive and restore it
description: Create a board from a script, find a board's ID from its key, and archive or restore a board, with the Boards API.
---

Create a board in the workspace, look up the ID that every board call needs, and archive a board you no longer work on, or restore it. In the app, boards live under **Board**: **Create board** on that page, and **Board settings** on a board for archiving, restoring and deleting.

## Decide first

**The key.** It's the prefix of every issue key on the board: `WEB` gives `WEB-1`, `WEB-2` and so on. It's 2–10 characters, an uppercase letter followed by uppercase letters or digits, and unique in the workspace, archived boards included. Choose it carefully: no call changes it later. Pull requests are linked to issues by these keys (see [Follow pull requests](/docs/cookbook/api/follow-pull-requests)), so a short key that won't appear by accident in branch names works best.

**Who can read it.**

| `readMode` | `groupIds` | Who can read the board |
| --- | --- | --- |
| `open` | `[]` | Every member of the workspace |
| `restricted` | Up to 100 group IDs | Editors, admins and owners, plus viewers in one of the groups |

Group IDs come from [List groups](/docs/api/workspace#list-groups). After the board is created, who can read it is changed in the app only.

**Where its data is stored.** A board's issues, comments and images are stored in one of the workspace's R2 storage roots, `rootId`. Only an R2 root can hold a board; an S3 or agent root can't. No call moves a board to another root.

**Archive or delete.**

| | Archive | Delete |
| --- | --- | --- |
| How | The API or the app | The app only: **Board settings** → **Delete board**, on an archived board |
| The board | Stays readable; every change is refused until it's restored | Is removed with its issues, comments, images and imports, for good |
| Listed | Only when you ask for archived boards | No |
| Undo | Restore it | Not possible |

Renaming a board is also app-only. Calling an app-only action with a token answers `403 AUTH_METHOD_NOT_ALLOWED`.

**Limits.** A workspace holds up to 100 boards, archived ones included.

## Before you start

- A token with `boards:manage` to create, archive and restore, and `boards:read` to list boards. To find a root, also `roots:read`. The **Board manager** template has all of these, plus `boards:write`. See [Create an API token](/docs/cookbook/api/create-a-token).
- The **admin** or **owner** role in the workspace. Editors and viewers get `403 BOARD_FORBIDDEN`, even with `boards:manage`.
- At least one R2 storage root. To connect one, see [Connect Storage](/docs/storage).
- `curl`, `jq` and `uuidgen`.

The steps use the `FILESTOR_BASE_URL` and `FILESTOR_API_TOKEN` exports from [Create an API token](/docs/cookbook/api/create-a-token).

## Steps

Creating, archiving and restoring a board each need an `Idempotency-Key` header holding a new UUID. If an answer is lost, run only the `curl` command again, in the same shell, so it reuses the key: when to resend with the same key and when to make a new one is described in [Create board issues from a script or CI](/docs/cookbook/api/create-issues-from-ci#when-to-resend-with-the-same-key).

1. **Find an R2 root.** List the roots you can see and keep the R2 ones:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/roots" \
     | jq '.[] | select(.provider == "r2") | { id, name, path }'
   ```

   A successful answer is `HTTP 200` with an array of roots; the filter leaves the R2 ones:

   ```json
   { "id": "…", "name": "Team bucket", "path": "r2://team-bucket" }
   ```

   An existing board's `rootId` works too. Set the one you choose:

   ```sh
   export ROOT_ID='<root id>'
   ```

2. **Create the board.**

   ```sh
   export CREATE_KEY=$(uuidgen)
   jq -n --arg root "$ROOT_ID" '{ key: "WEB", name: "Website", readMode: "open", groupIds: [], rootId: $root }' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X POST \
       -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       -H "Idempotency-Key: $CREATE_KEY" \
       -H 'Content-Type: application/json' \
       --data-binary @- \
       "$FILESTOR_BASE_URL/api/boards"
   ```

   A successful answer is `HTTP 201` with the new board. `capabilities` says what you may do on it, and `groupIds` (shown to admins and owners on a single board) the groups that can read it:

   ```json
   {
     "id": "…",
     "key": "WEB",
     "name": "Website",
     "readMode": "open",
     "settingsRev": "1",
     "archivedAt": null,
     "createdAt": "2026-11-25T09:14:02.118Z",
     "updatedAt": "2026-11-25T09:14:02.118Z",
     "capabilities": { "read": true, "write": true, "manage": true, "uploads": true },
     "rootId": "…",
     "groupIds": []
   }
   ```

   The name is trimmed and must then be 1–120 characters.

3. **Find a board's ID from its key.** Every other board call takes the board's `id`, not its key. List the boards and pick the key:

   ```sh
   export BOARD_ID=$(curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'limit=100' --data-urlencode 'archived=true' \
     "$FILESTOR_BASE_URL/api/boards" \
     | jq -r --arg key WEB '.items[] | select(.key == $key) | .id')
   echo "$BOARD_ID"
   ```

   The list holds the boards you can read, ordered by key, with archived ones only when you send `archived=true`. A workspace has at most 100 boards, so one page of `limit=100` holds them all. An empty result means no board with that key exists or you can't read it.

4. **Archive the board** when work on it has stopped. Send its current `settingsRev`:

   ```sh
   export SETTINGS_REV=$(curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID" | jq -r .settingsRev)
   export ARCHIVE_KEY=$(uuidgen)
   jq -n --arg rev "$SETTINGS_REV" '{ expectedSettingsRev: $rev }' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X POST \
       -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       -H "Idempotency-Key: $ARCHIVE_KEY" \
       -H 'Content-Type: application/json' \
       --data-binary @- \
       "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/archive"
   ```

   A successful answer is `HTTP 200` with the board, `archivedAt` set and `settingsRev` one higher. Archiving a board that is already archived also answers `200` and changes nothing; the revision isn't checked then.

5. **Restore it** to work on it again. Read `settingsRev` again, since archiving changed it, and send it the same way:

   ```sh
   export SETTINGS_REV=$(curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID" | jq -r .settingsRev)
   export RESTORE_KEY=$(uuidgen)
   jq -n --arg rev "$SETTINGS_REV" '{ expectedSettingsRev: $rev }' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X POST \
       -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       -H "Idempotency-Key: $RESTORE_KEY" \
       -H 'Content-Type: application/json' \
       --data-binary @- \
       "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/restore"
   ```

   A successful answer is `HTTP 200` with the board, `archivedAt` back to `null`.

## Check that it worked

Get the board:

```sh
curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID" \
  | jq '{ key, name, readMode, archivedAt, capabilities }'
```

A new or restored board has `archivedAt` `null` and `capabilities.write` `true`; an archived one has `archivedAt` set and `capabilities.write` `false`. In the app, the board appears under **Board**, and an archived one shows **This board is archived** in **Board settings**.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `400 BOARD_INVALID_INPUT` | A value breaks a rule; `error` says which: the key's pattern, the name's length, `Unknown group`, `Unknown root`, or `This root can't store boards` (not an R2 root) | Fix the value and send it with a new key |
| `422` with `"type": "validation"` | A required field is missing or has the wrong type, such as no `groupIds` | Send every field; `groupIds` is `[]` for an open board |
| `409 BOARD_KEY_TAKEN` | The workspace already uses or reserves that key, including keys held by archived boards | Choose another key |
| `409 BOARD_LIMIT` | The workspace already has 100 boards | Delete an archived board in the app first |
| `409 BOARD_SETTINGS_CONFLICT` | The board changed since you read `settingsRev`; `conflict.settingsRev` is the current one | Read the board again and send the new revision |
| `404 BOARD_NOT_FOUND` | No board with that ID, or you can't read it | Look the ID up again (step 3) |
| `403 BOARD_FORBIDDEN` | Your role isn't admin or owner | Ask an admin to create the board, or to change your role |
| `403 INSUFFICIENT_SCOPE` | The token lacks `boards:manage` (or `roots:read` for step 1) | Create a token with the **Board manager** template |
| `403 AUTH_METHOD_NOT_ALLOWED` | The action is app-only: renaming, changing who can read, deleting | Do it in **Board settings** |
| `400 BOARD_IDEMPOTENCY_KEY_REQUIRED`, `409 IDEMPOTENCY_KEY_REUSED` | The key is missing or not a UUID, or was used for a different request | See [Create board issues from a script or CI](/docs/cookbook/api/create-issues-from-ci#when-to-resend-with-the-same-key) |

## Next

- [Create board issues from a script or CI](/docs/cookbook/api/create-issues-from-ci)
- [Report on a board](/docs/cookbook/api/report-on-a-board)
