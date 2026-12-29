---
order: 40
path: /docs/cookbook/agents/link-pull-requests-to-issues
navTitle: Link Pull Requests
title: Link an agent's pull requests to its issues
description: Name branches and pull requests after the issue key so they appear on the issue, and let opening and merging them move the issue.
---

Once a workspace has GitHub connected, a pull request whose branch name or title contains an issue key, such as `WEB-12`, appears on that issue, for everyone who can read the board. Opening it moves the issue to **In progress**, and merging it moves the issue to **Done**. The agent doesn't call Filestor to link anything: it only has to name its work after the issue. Filestor never writes to GitHub.

## Decide first

**Where the key goes.** Filestor reads the branch name first, then the title, and takes the first key it finds that belongs to a board in your workspace. A key matches in any letter case, as a whole word: letters or digits directly before or after it stop the match.

| Branch or title | Links to |
| --- | --- |
| `web-12-fix-redirect` | `WEB-12` |
| `ada/web-12-fix-redirect` | `WEB-12` |
| `WEB-12: Fix the sign-in redirect` | `WEB-12` |
| `web-123-…` | `WEB-123`, not `WEB-12` |
| `xweb-12-…` | Not `WEB-12`: the letter before it joins the word |
| Branch `web-12-redirect`, title `API-3 Redirect` | `WEB-12`: the branch is read first |

Put the key at least in the branch name: it's set when the agent creates the branch, and it wins over the title. Putting it in the title too makes the link obvious to reviewers on GitHub.

**One issue, many pull requests.** Each pull request belongs to one issue, and an issue can have any number of them. Split a large change into several pull requests that all name the same key; they all show on the issue.

**What moves the issue.** The automation is always on and only moves an issue forward:

| On GitHub | The issue |
| --- | --- |
| A pull request is opened, as a draft or ready for review | Moves to **In progress**, unless it's already there or further |
| A pull request is merged | Moves to **Done** |
| A pull request is closed without merging | Doesn't move |
| Anything, when the issue is **Canceled** or archived | Doesn't move |

On a board with several columns in one category, the issue moves to the first column of that category in board order, and one already in a column of that category stays there.

A state change made by a person or a token wins: an event from no later than the issue's last such change is ignored, and each pull request makes each move only once. So if the agent sets the issue to `done` itself, a later merge changes nothing, and if a person moves the issue back to **Todo** after the pull request opened, the open pull request doesn't move it again; its merge still does. Filestor records these moves as made by GitHub.

**Who finishes the issue.** Usually the merge: the agent comments the pull request, leaves the issue **In progress**, and merging moves it to **Done**. If the agent opens several pull requests for one issue, the first merge moves it to **Done**, even while the others are still open; move it back yourself if the issue isn't finished.

**Issues imported from GitHub.** Importing GitHub issues was removed, and the imported copies became regular issues. Their repository's pull requests link by key like any other.

## Before you start

- GitHub connected to the workspace: an owner or admin chooses **Connect GitHub account** in **Settings → Integrations** and lets the Filestor app read the repository the agent pushes to. Nothing is set per board.
- The agent claiming its issues as in [Work an issue end to end](/docs/cookbook/agents/work-an-issue-end-to-end), with `claimed.json` saved.
- `git` and the GitHub CLI `gh` for the agent, and its token with `boards:read` to check the link and `boards:write` to comment.

Filestor follows pull requests as GitHub reports them opened and changed. It doesn't look for pull requests that existed before, so name new work after the issue from the start.

## Steps

1. **Name the branch after the issue.** Take the key from the claimed issue:

   ```sh
   export ISSUE_KEY=$(jq -r '.key' claimed.json)
   git switch -c "$(printf '%s' "$ISSUE_KEY" | tr '[:upper:]' '[:lower:]')-fix-sign-in-redirect"
   ```

   The branch is `web-12-fix-sign-in-redirect`.

2. **Open the pull request with the key in its title.**

   ```sh
   git push -u origin HEAD
   gh pr create --title "$ISSUE_KEY Fix the sign-in redirect" \
     --body "Keeps the requested page through sign-in. Board issue: $ISSUE_KEY."
   ```

   GitHub tells Filestor the pull request was opened. The issue moves to **In progress** if it wasn't there already.

3. **Comment the pull request on the issue.** It already shows in the issue's **Pull requests** section; a comment tells people watching the activity what the agent did:

   ```sh
   export COMMENT_KEY=$(uuidgen)
   jq -n --arg body "Opened $(gh pr view --json url --jq .url) for review." '{ body: $body }' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X POST \
         -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H "Filestor-Client: $FILESTOR_CLIENT_LABEL" \
         -H "Idempotency-Key: $COMMENT_KEY" \
         -H 'Content-Type: application/json' --data-binary @- \
         "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/comments"
   ```

   A successful answer is `HTTP 201` with the comment.

4. **Check the link.** List the issue's pull requests:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/pull-requests" \
     | jq '{ items: [.items[] | { number, title, state, headLabel, checks: .checks.rollup }], coverage }'
   ```

   A successful answer is `HTTP 200` with the pull request:

   ```json
   {
     "items": [
       { "number": 725, "title": "WEB-12 Fix the sign-in redirect", "state": "open", "headLabel": "acme:web-12-fix-sign-in-redirect", "checks": "pending" }
     ],
     "coverage": "complete"
   }
   ```

   It can take a few minutes to appear. Reading its checks and reviews to decide what to do next is on [Follow pull requests](/docs/cookbook/api/follow-pull-requests).

5. **Leave the issue In progress until the merge.** When the pull request is merged, the issue moves to **Done** without a call from the agent.

## Check that it worked

The issue page in the app lists the pull request under **Pull requests**, with its state and **View on GitHub**, and the issue's card shows a line such as **1 PR · 1 open**. After the merge, the issue is in **Done**, and the board's **Activity** shows **GitHub moved WEB-12**. From a script, the issue's history has a `moved` row from GitHub, with no actor:

```sh
curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
  "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/activity" \
  | jq -c '.items[] | select(.origin == "github_sync") | { action, fields, actor, origin, createdAt }'
```

```json
{"action":"moved","fields":["state"],"actor":null,"origin":"github_sync","createdAt":"2026-11-24T12:47:08.458Z"}
```

The issue's `pullRequests` counts it too, for example `{ "total": 1, "merged": 1, … }`.

## If something goes wrong

| Answer or symptom | What it means | What to do |
| --- | --- | --- |
| `404 BOARD_ISSUE_NOT_FOUND` from the pull request list, and the issue's `pullRequests` is `null` | The board doesn't follow pull requests yet: no pull request has named one of its keys, or the board imports the repository's issues (see **Decide first**) | Check the branch and title (below); the first pull request that names one of the board's keys links its repository to the board |
| The pull request doesn't appear | The key is misspelled, glued to other letters or digits, or another board's key comes first in the branch; GitHub isn't connected; or the Filestor app can't read the repository | Check the name against the table in **Decide first**; ask an owner or admin to check **Settings → Integrations** |
| It appears on the wrong issue | The branch names another key, and the branch is read before the title | Correcting the title only helps when the branch names no key; otherwise open the pull request from a correctly named branch |
| The issue didn't move when the pull request opened | It was already **In progress** or further, someone changed its state after the pull request opened, or it's **Canceled** or archived | Expected; move it yourself if needed |
| The issue didn't move to **Done** on merge | A person or token changed its state after the merge time, or it's **Canceled** or archived | Move it yourself |
| `coverage` isn't `complete`, or `someUnavailable` is `true` | GitHub access for the repository was lost, or couldn't be read | Ask an owner or admin to check the GitHub connection |
| A pull request vanished from the issue | An owner or admin hid it, or its branch and title no longer name the key | Hidden pull requests stay hidden; rename the title if it lost the key |

## Next

- [Follow pull requests](/docs/cookbook/api/follow-pull-requests): checks, reviews and the board's pull request filters from a script.
- [Review what agents did](/docs/cookbook/agents/review-what-agents-did)
