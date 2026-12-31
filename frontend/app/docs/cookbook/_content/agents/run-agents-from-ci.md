---
order: 60
path: /docs/cookbook/agents/run-agents-from-ci
navTitle: Run Agents from CI
title: Run a coding agent from CI on a schedule
description: Have a scheduled CI job claim the next waiting issue on a board, run a coding agent on it, and hand the issue back if the run fails.
---

A scheduled job that keeps a board moving without anyone starting the agent: on each run it claims the most urgent waiting issue, gives it to a coding agent in the repository's checkout, and hands the issue back with a comment if the run fails. The example uses GitHub Actions; the two scripts work in any CI.

## Decide first

**Claim in the script, not in the agent.** The script claims the issue before the agent starts, with the revisions it just read. If two runs overlap, or a person takes the issue at the same moment, only one claim succeeds and the other gets `409` and tries the next issue. The agent then starts on an issue that is already its own.

**Which issues.** The script takes `todo` issues assigned to the token's user by default (`ASSIGNEE=me`), so people choose the agent's work by assigning issues to it. Set `ASSIGNEE=unassigned` to let it take any unassigned issue instead. Either way it skips issues with an open question and takes priority 1 (**Urgent**) first and 0 (**None**) last. [Work an issue end to end](/docs/cookbook/agents/work-an-issue-end-to-end) explains each choice.

**Whose token.** A token made for this job alone, with the **Board agent** template, stored as a CI secret. Preferably on a separate Filestor account for the agent, so issues assigned to that account are the job's and its work doesn't look like yours; see [Connect a coding agent](/docs/cookbook/agents/connect-a-coding-agent).

**Resume before claiming.** An agent that asks a person a question ends its run and leaves the issue **In progress** and assigned to itself ([Ask a person a question](/docs/cookbook/agents/ask-a-person-a-question)). Each run therefore first looks at the agent's own **In progress** issues: one without an open question and without an open pull request, because a person answered or a run stopped without finishing, is resumed before any new issue is claimed. Issues still waiting on a person, for an answer or for a review of their pull request, are left alone; merging the pull request moves the issue to **Done** ([Link pull requests to issues](/docs/cookbook/agents/link-pull-requests-to-issues)). This is another reason to give the agent its own account: your own **In progress** issues would be resumed too, and with your token your reply doesn't answer the agent's question, so choose **Mark answered** after replying or the issue stays skipped.

**One issue per run.** Each run claims or resumes at most one issue. Run more often rather than claiming several, so a failure affects one issue.

**What a failed run does.** The job comments the run's link on the issue and moves it to **Backlog** without an assignee. Neither `ASSIGNEE=me` nor `ASSIGNEE=unassigned` picks up a **Backlog** issue, so the next run doesn't retry it in a loop; a person reads the comment and moves it back to **Todo** when it's ready to try again. If someone changed the issue meanwhile, their change stays.

## Before you start

- A token with `boards:read` and `boards:write` ([Create an API token](/docs/cookbook/api/create-a-token)) and the board's ID ([Create a board](/docs/cookbook/api/create-a-board), step 3).
- The board's instructions in the repository's `AGENTS.md` or `CLAUDE.md`, as in [Connect a coding agent](/docs/cookbook/agents/connect-a-coding-agent), step 4, so the agent comments, names its pull request after the issue and finishes.
- A coding agent that can run without a person at the keyboard, with its own API key stored as a CI secret. How to run it non-interactively, and which commands it may run there, is in your agent's documentation.
- `curl`, `jq` and `uuidgen` on the runner.

## Steps

1. **Store the settings in CI.** In GitHub, under the repository's **Settings → Secrets and variables → Actions**, add the secret `FILESTOR_API_TOKEN` and the variables `FILESTOR_BASE_URL` (`https://app.filestor.com`) and `FILESTOR_BOARD_ID`. Add your agent's API key as a secret too.

2. **Add the claim script** as `scripts/claim-next-issue.sh`. It writes the claimed issue to `claimed.json`, or nothing when no issue is waiting:

   ```sh
   #!/usr/bin/env bash
   # Claims the most urgent waiting issue and writes it to claimed.json.
   set -euo pipefail
   : "${FILESTOR_BASE_URL:?}" "${FILESTOR_API_TOKEN:?}" "${BOARD_ID:?}" "${FILESTOR_CLIENT_LABEL:?}"
   ASSIGNEE="${ASSIGNEE:-me}"
   rm -f claimed.json

   MEMBER_ID=$(curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/principal" \
     | jq -r '.organization.memberId')

   # Every page of issues in a state for an assignee, as one JSON array.
   list_all() {
     local cursor='' status
     : > pages.jsonl
     while :; do
       status=$(curl -sS -G -o page.json -w '%{http_code}' -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         --data-urlencode "state=$1" --data-urlencode "assignee=$2" --data-urlencode 'limit=100' \
         ${cursor:+--data-urlencode "cursor=$cursor"} \
         "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues")
       if [ "$status" != 200 ]; then
         echo "Listing issues failed with HTTP $status $(jq -r '.code // empty' page.json 2>/dev/null || true)" >&2
         exit 1
       fi
       jq -c '.items[]' page.json >> pages.jsonl
       cursor=$(jq -r '.nextCursor // empty' page.json)
       [ -n "$cursor" ] || break
     done
     jq -s '.' pages.jsonl
   }
   # Without an open question, Urgent first and None last.
   MOST_URGENT='[.[] | select(.openQuestion == null)] | sort_by(if .priority == 0 then 5 else .priority end)'

   # First, resume an issue the agent already holds: one whose question was answered,
   # or a run that stopped without finishing or handing back. An issue with an open
   # pull request is waiting for review, not for the agent, so it's left alone.
   list_all in_progress me > held.json
   RESUMABLE='[.[] | select((.pullRequests.open // 0) == 0)]'
   if jq -e "$RESUMABLE | $MOST_URGENT | length > 0" held.json > /dev/null; then
     jq "$RESUMABLE | $MOST_URGENT | first" held.json > claimed.json
     echo "Resuming $(jq -r '.key' claimed.json)"; exit 0
   fi

   # Otherwise claim the most urgent waiting issue.
   list_all todo "$ASSIGNEE" > issues.json
   jq -c "$MOST_URGENT | .[]" issues.json > candidates.jsonl

   while read -r issue; do
     ISSUE_ID=$(jq -r '.id' <<<"$issue")
     CLAIM_KEY=$(uuidgen)
     status=$(jq --arg me "$MEMBER_ID" \
         '{ set: { state: "in_progress", assigneeMemberId: $me },
            expected: { state: .revisions.state, assigneeMemberId: .revisions.assignee } }' <<<"$issue" \
       | curl -sS -o answer.json -w '%{http_code}' -X PATCH \
           -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
           -H "Filestor-Client: $FILESTOR_CLIENT_LABEL" \
           -H "Idempotency-Key: $CLAIM_KEY" \
           -H 'Content-Type: application/json' --data-binary @- \
           "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID")
     code=$(jq -r '.code // empty' answer.json 2>/dev/null || true)
     if [ "$status" = 200 ]; then
       mv answer.json claimed.json; echo "Claimed $(jq -r '.key' claimed.json)"; exit 0
     elif [ "$status" = 409 ] && [ "$code" = BOARD_FIELD_CONFLICT ]; then
       echo "$(jq -r '.key' <<<"$issue") was taken or changed; trying the next issue"
     else
       echo "Claim failed with HTTP $status $code" >&2; cat answer.json >&2; exit 1
     fi
   done < candidates.jsonl
   echo "No issue to work on"
   ```

   A successful run prints `Resuming WEB-9` or `Claimed WEB-12` and leaves the issue in `claimed.json`; or prints `No issue to work on`. It reads every page of each list (`nextCursor`) before choosing, so the most urgent issue wins however long the list is. A list or claim that fails for any other reason than a `409 BOARD_FIELD_CONFLICT` stops the job, with the status and code in the log: the codes are in [Work an issue end to end](/docs/cookbook/agents/work-an-issue-end-to-end), section **If something goes wrong**.

3. **Add the hand-back script** as `scripts/hand-back-issue.sh`. It comments the run's link and moves the claimed issue to **Backlog**, unassigned, unless someone changed it since the claim:

   ```sh
   #!/usr/bin/env bash
   # Hands the issue in claimed.json back after a failed run.
   set -euo pipefail
   : "${FILESTOR_BASE_URL:?}" "${FILESTOR_API_TOKEN:?}" "${BOARD_ID:?}" "${FILESTOR_CLIENT_LABEL:?}" "${RUN_URL:?}"
   ISSUE_ID=$(jq -r '.id' claimed.json)

   HANDBACK_KEY=$(uuidgen)
   status=$(jq '{ set: { state: "backlog", assigneeMemberId: null },
         expected: { state: .revisions.state, assigneeMemberId: .revisions.assignee } }' claimed.json \
     | curl -sS -o handback.json -w '%{http_code}' -X PATCH \
         -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H "Filestor-Client: $FILESTOR_CLIENT_LABEL" \
         -H "Idempotency-Key: $HANDBACK_KEY" \
         -H 'Content-Type: application/json' --data-binary @- \
         "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID") || status=000
   code=$(jq -r '.code // empty' handback.json 2>/dev/null || true)
   echo "Hand back: HTTP $status $code"

   # Say what happened: handed back, left as someone changed it, or not handed back.
   if [ "$status" = 200 ]; then
     BODY="The scheduled agent run failed and moved this issue to Backlog: $RUN_URL"
   elif [ "$status" = 409 ] && [ "$code" = BOARD_FIELD_CONFLICT ]; then
     BODY="The scheduled agent run failed: $RUN_URL. The issue changed after the run claimed it, so it was left as it is."
   else
     BODY="The scheduled agent run failed: $RUN_URL. Moving this issue back failed (HTTP $status $code), so it's still claimed: move it yourself."
   fi
   COMMENT_KEY=$(uuidgen)
   jq -n --arg body "$BODY" '{ body: $body }' \
     | curl -sS -o /dev/null -w 'Comment: HTTP %{http_code}\n' -X POST \
         -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H "Filestor-Client: $FILESTOR_CLIENT_LABEL" \
         -H "Idempotency-Key: $COMMENT_KEY" \
         -H 'Content-Type: application/json' --data-binary @- \
         "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/comments"
   ```

   A successful run prints `Hand back: HTTP 200` and `Comment: HTTP 201`. `Hand back: HTTP 409 BOARD_FIELD_CONFLICT` means the agent or a person already changed the state or assignee: their change stays, and the comment says the issue was left as it is. Any other answer, such as a `503`, means the hand-back didn't happen: the comment says so with the status and code, so a person moves the issue.

4. **Add the workflow** as `.github/workflows/board-agent.yml`. It runs every hour and on demand, never two at a time, and runs the agent only when an issue was claimed. Replace the **Run the agent** command with your agent's non-interactive command, and send the `Filestor-Client` name of the agent you run:

   ```yaml
   name: Board agent
   on:
     schedule:
       - cron: "0 * * * *"
     workflow_dispatch:
   concurrency:
     group: board-agent
     cancel-in-progress: false
   jobs:
     work:
       runs-on: ubuntu-latest
       permissions:
         contents: write
         pull-requests: write
       env:
         FILESTOR_BASE_URL: ${{ vars.FILESTOR_BASE_URL }}
         FILESTOR_API_TOKEN: ${{ secrets.FILESTOR_API_TOKEN }}
         BOARD_ID: ${{ vars.FILESTOR_BOARD_ID }}
         FILESTOR_CLIENT_LABEL: claude-code/2.1.0
         RUN_URL: ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}
       steps:
         - uses: actions/checkout@v4
         - name: Claim the next issue
           id: claim
           run: |
             bash scripts/claim-next-issue.sh
             if [ -f claimed.json ]; then echo "claimed=true" >> "$GITHUB_OUTPUT"; fi
         - name: Run the agent
           if: steps.claim.outputs.claimed == 'true'
           run: |
             export ISSUE_ID=$(jq -r '.id' claimed.json)
             export ISSUE_KEY=$(jq -r '.key' claimed.json)
             PROMPT=$(jq -r '"Work on Filestor board issue \(.key): \(.title)\n\n\(.description)\n\nThe issue is already claimed for you (ISSUE_ID is set). Read its comments first: if you asked a question earlier, the answer is there. Follow the Filestor board section of AGENTS.md from the progress comments on."' claimed.json)
             your-agent-command "$PROMPT"
         - name: Hand the issue back
           if: failure() && steps.claim.outputs.claimed == 'true'
           run: bash scripts/hand-back-issue.sh
   ```

   The agent also needs its own API key from your secrets, and GitHub credentials to push a branch and open a pull request; give it only what it needs.

5. **Run it once by hand.** In GitHub, open **Actions**, choose **Board agent**, then **Run workflow**, and watch the log.

## Check that it worked

The **Claim the next issue** step prints `Claimed WEB-12` (or `No issue to work on`), and on the board that issue is **In progress**, assigned to the agent's account, with the change shown **via Claude Code** in the board's **Activity**. From a script, the board's newest token work names it:

```sh
curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
  --data-urlencode 'origin=token' --data-urlencode 'limit=5' \
  "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/activity" \
  | jq -c '.items[] | { createdAt, issue: .issue.key, action, fields, client }'
```

```json
{"createdAt":"2026-11-25T03:00:12.402Z","issue":"WEB-12","action":"fields_updated","fields":["state"],"client":"Claude Code"}
```

When the agent finishes, its comments, its pull request and the move to **Done** follow as in [Work an issue end to end](/docs/cookbook/agents/work-an-issue-end-to-end) and [Link pull requests to issues](/docs/cookbook/agents/link-pull-requests-to-issues).

## If something goes wrong

| Answer or symptom | What it means | What to do |
| --- | --- | --- |
| `No issue to work on` every run | Nothing is in **Todo** for the token's user, or every candidate has an open question | Assign an issue to the agent's account, answer its questions, or set `ASSIGNEE=unassigned` |
| `was taken or changed` for each candidate | Every issue was claimed by someone else between the list and the claim | Nothing to do; the next run lists again |
| `Listing issues failed with HTTP 401 INVALID_API_TOKEN` | The secret is missing, expired or revoked | Create a new token and update the `FILESTOR_API_TOKEN` secret |
| `Listing issues failed with HTTP 403 INSUFFICIENT_SCOPE`, or `Claim failed with HTTP 403 INSUFFICIENT_SCOPE` or `BOARD_FORBIDDEN` | The token lacks `boards:read` or `boards:write`, or its user is a viewer | See [Connect a coding agent](/docs/cookbook/agents/connect-a-coding-agent) |
| `Listing issues failed with HTTP 404 BOARD_NOT_FOUND` | `FILESTOR_BOARD_ID` is wrong, or the token's user can't read the board | Check the variable |
| `Claim failed with HTTP 409 BOARD_ARCHIVED` | The board is archived | Disable the workflow or point it at another board |
| `uuidgen: command not found` | The runner doesn't have `uuidgen` | Install it on the runner, or use another UUID generator |
| Issues stay **In progress** after failed runs | The hand-back step didn't run, for example because the job was canceled | Hand them back as in [Work an issue end to end](/docs/cookbook/agents/work-an-issue-end-to-end), step 7 |

## Next

- [Review what agents did](/docs/cookbook/agents/review-what-agents-did): what the scheduled agent did, run by run.
- [Ask a person a question](/docs/cookbook/agents/ask-a-person-a-question): a scheduled agent that asks ends its run and finds the answer on a later one.
