---
order: 17
path: /docs/cookbook/api/follow-pull-requests
navTitle: Follow Pull Requests
title: Follow the pull requests linked to issues
description: See which GitHub repositories a board links, read an issue's pull requests with their reviews and checks, and hide a pull request. The import operations that went with GitHub imports answer 410.
---

When the workspace has connected GitHub, pull requests that name an issue's key show up on that issue, with their state, reviews and checks, and they move the issue along as they open and merge. This page reads that from a script: which repositories a board links and an issue's pull requests. It also covers what a manager can change by API: hiding a pull request. Pausing and resuming an import's sync, reading an imported issue's GitHub source and comments, and hiding a GitHub comment went with imports and answer `410 BOARD_GITHUB_IMPORT_REMOVED`. In the app, GitHub is connected in **Settings → Integrations**, and a board's linked repositories are under **Board settings** → **GitHub**.

## Decide first

**How a pull request links to an issue.** Filestor reads the pull request's branch, then its title, for the key of a board in the workspace: `WEB-12` in any case, as a whole word. `web-12-fix-redirect` and `WEB-12: fix the redirect` both link to `WEB-12`; `WEB-120` and `XWEB-12` don't. The first key found wins, and archived boards are skipped. The first such pull request also links the repository to the board, with no setup on the board.

**What it does to the issue.**

| The pull request | The issue |
| --- | --- |
| Is opened, as a draft or ready | Moves to **In progress** |
| Is merged | Moves to **Done** |
| Is closed without merging | Stays where it is |

An issue only moves forward, never out of **Done** or **Canceled**, and an archived issue doesn't move. It moves to the board's first column of the category (`stateId` names the column), unless it's already in that category. A move a person (or a token) makes after the pull request's event wins: a late event never undoes it. Filestor never writes to GitHub.

**The kinds of linked repository.** Each linked repository is a binding with a `mode`:

| `mode` | How it's created | What it does |
| --- | --- | --- |
| `pull_requests` | By itself, from the first pull request naming the board's key | Links pull requests to the board's own issues |
| `import_once` | An import, before importing was removed | Copied the repository's issues to the board once |
| `continuous` | An import kept in sync, before importing was removed | Copied the issues and kept the copies up to date |

Importing GitHub issues was removed: no new `import_once` or `continuous` binding can be started (`410 BOARD_GITHUB_IMPORT_REMOVED`), and existing ones became `pull_requests` links as their copies became regular issues. A former copy is edited and moved like any other issue, and its pull requests link by key like any other issue's.

**What the API can and can't do.**

| By API | In the app only |
| --- | --- |
| Read linked repositories and an issue's pull requests | Connecting GitHub (**Settings → Integrations** → **Connect GitHub account**) |
| Hide a pull request | |

**Hiding is for good.** Hiding a pull request removes it from every issue on the board, with its reviews and checks, and later refreshes skip it. It stays on GitHub; nothing brings it back to the board.

## Before you start

- To read pull requests: a token with `boards:read`, and any role that can read the board.
- To read linked repositories, hide and preview: also `boards:manage`, and the **admin** or **owner** role. The **Board manager** template has both scopes. See [Create an API token](/docs/cookbook/api/create-a-token).
- GitHub connected to the workspace, in **Settings → Integrations**.
- The board's ID ([Create a board](/docs/cookbook/api/create-a-board), step 3) and the issue's ([Update issues](/docs/cookbook/api/update-issues), step 1).
- `curl`, `jq` and `uuidgen`.

Hiding needs an `Idempotency-Key` holding a new UUID. If an answer is lost, run only the `curl` command again, in the same shell, so it reuses the key: see [When to resend with the same key](/docs/cookbook/api/create-issues-from-ci#when-to-resend-with-the-same-key).

## Steps

1. **List the board's linked repositories.**

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/github/bindings" \
     | jq '.items[] | { id, repository: .repository.fullName, mode, status, pauseReason, accountId, accountLogin }'
   ```

   A successful answer is `HTTP 200` with `{ items }`, one per repository:

   ```json
   {
     "id": "…",
     "repository": "acme/website",
     "mode": "pull_requests",
     "status": "complete",
     "pauseReason": null,
     "accountId": "…",
     "accountLogin": "acme"
   }
   ```

   | `status` | Meaning |
   | --- | --- |
   | `queued` | Being linked |
   | `complete` | Linked: its pull requests show on the issues they name |
   | `paused` | Not following; `pauseReason` is `access`: the GitHub account can't read the repository anymore. It resumes by itself within 15 minutes of access returning |
   | `unlinked`, `removing` | Unlinked in the app; being removed |

   A binding also carries `issueState`, `counts`, `partialReasons`, `syncedThrough` and `needsReconcile`, fixed since GitHub imports were removed.

   To read one binding again, `GET` it by ID: `"$FILESTOR_BASE_URL/api/boards/$BOARD_ID/github/bindings/$BINDING_ID"`.

2. **Read an issue's pull requests.** First, the issue's `pullRequests` gives counts; it's `null` when the issue has no pull request tracking, on a board without a linked repository:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID" \
     | jq '.pullRequests'
   ```

   ```json
   { "total": 1, "open": 0, "draft": 0, "merged": 1, "closed": 0, "failingChecks": 0, "awaitingReview": 0,
     "linkedOutsideScope": false, "linkedNotLoaded": false, "someUnavailable": false, "coverage": "complete" }
   ```

   Then the pull requests themselves:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/pull-requests" \
     | jq '.items[] | { id, number, title, state, htmlUrl, headLabel, approvals: .reviews.approvals, checks: .checks.rollup, failing: .checks.failing }'
   ```

   A successful answer is `HTTP 200` with `{ items, someUnavailable, linksTruncated, linkedOutsideScope, linkedNotLoaded, coverage }`. `linksTruncated`, `linkedOutsideScope` and `linkedNotLoaded` described issues imported from GitHub and are always `false`, and `coverage` is `complete`. Each item is a pull request:

   ```json
   {
     "id": "…",
     "number": 725,
     "title": "WEB-12 fix the sign-in redirect",
     "state": "merged",
     "htmlUrl": "https://github.com/acme/website/pull/725",
     "headLabel": "acme:web-12-fix-redirect",
     "approvals": 1,
     "checks": "passing",
     "failing": 0
   }
   ```

   `state` is `draft`, `open`, `merged` or `closed`. The full item also has the author, `mergedBy`, the commit counts, every reviewer under `reviews.reviewers` and every check under `checks.items` (name, `status`, `conclusion`, `detailsUrl`). An issue without pull request tracking answers `404 BOARD_ISSUE_NOT_FOUND` here. To list the issues whose pull requests need attention, use the `prRollup` filter (`open`, `failing`, `awaiting_review`) of [Report on a board](/docs/cookbook/api/report-on-a-board).

3. **Hide a pull request** that was linked by mistake. Read **Decide first** before you do: it can't be undone by API.

   ```sh
   export PR_ID='<pull request id from step 2>'
   export HIDE_KEY=$(uuidgen)
   curl -sS -w '\nHTTP %{http_code}\n' -X POST \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H "Idempotency-Key: $HIDE_KEY" \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/pull-requests/$PR_ID/hide"
   ```

   A successful answer is `HTTP 200` with `{ "repositoryId": 123456789, "nodeId": "…", "hiddenAt": "…", "affectedIssueIds": ["…"], "hiddenNow": true }`: the issues it was removed from, each of which gets a `pr_hidden` activity row.

## Check that it worked

Read the issue's pull requests again (step 2): a pull request whose branch names the issue's key is listed, and the issue's `state` followed it. The issue's activity has a `pr_linked` row with origin `github_sync`, then one `pr_state_changed` row each time the pull request changes state, `pr_checks_failing` when its checks start failing and `pr_checks_recovered` when they pass again; a pull request that stops naming the issue leaves a `pr_unlinked` row. After hiding one, it's gone from the list and the issue's activity has a `pr_hidden` row. In the app, the issue's page lists the same pull requests, and the board's **Board settings** → **GitHub** the same repositories.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `404 BOARD_ISSUE_NOT_FOUND` on pull requests | The issue has no pull request tracking: the board has no linked repository | Open a pull request naming the key, with GitHub connected |
| `404 BOARD_PULL_REQUEST_NOT_FOUND` | No such linked pull request on this board, or it's already hidden | Read step 2 again |
| `404 BOARD_GITHUB_BINDING_NOT_FOUND` | Wrong binding ID for this board | Read step 1 again |
| `409 BOARD_GITHUB_ACCOUNT_INACTIVE` | The GitHub account is suspended or removed | Check it in **Settings → Integrations** |
| `429 BOARD_GITHUB_RATE_LIMITED` | GitHub is limiting Filestor's requests | Wait `Retry-After` seconds when present, then try again |
| `503 BOARD_GITHUB_UNAVAILABLE` | GitHub didn't answer | Try again shortly |
| `410 BOARD_GITHUB_IMPORT_REMOVED` | The operation went with GitHub imports: pausing or resuming sync, reading an imported issue's GitHub source or comments, or hiding a GitHub comment | Read the issue's pull requests (step 2) instead |
| `403 BOARD_FORBIDDEN` | Linked repositories and hiding need the admin or owner role | Ask an admin |
| `403 INSUFFICIENT_SCOPE` | The token lacks `boards:manage` (or `boards:read`) | Create a token with the **Board manager** template |

## Next

- [Report on a board](/docs/cookbook/api/report-on-a-board): `prRollup` and the work summary's pull request counts.
- [Update issues](/docs/cookbook/api/update-issues): editing and moving issues, former copies included.
