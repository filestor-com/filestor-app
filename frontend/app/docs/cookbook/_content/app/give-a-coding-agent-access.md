---
order: 80
path: /docs/cookbook/app/give-a-coding-agent-access
navTitle: Give a Coding Agent Access
title: Give a coding agent access to a board
description: Create a Board agent token for Claude Code, Codex or another coding agent, hand it over without exposing it, and see the agent's work on the board.
---

Let a coding agent such as Claude Code or Codex read a board's issues, move them, comment, ask questions and attach screenshots, with a token that can do nothing else. You create the token in **Settings → API Tokens**. The agent's work then shows on the board, marked with the agent's name.

## Decide first

**Whose name the work is under.** A token acts as the person who created it. Everything the agent does appears as that person, followed by the tool, such as `via Claude Code`, and the token can never do more than that person's role allows.

| Option | Result |
| --- | --- |
| You create the token | The agent's work appears under your name. Simplest. |
| A separate Filestor account for the agent, invited as an **editor**, creates the token | The work appears under the agent account's name. It takes a seat in the workspace, like any member. |

**What the token may do.** Use the **Board agent** template: `roots:read`, `boards:read` and `boards:write`. With it the agent can read every board you can read, create, edit, move, archive and restore issues, assign them, comment, ask and answer questions, and upload images. It can't create or archive boards, manage GitHub links, or touch files, sharing or members. It needs the **editor** role or above. For other jobs, see [Token use cases](/docs/cookbook/api/token-use-cases).

**Team instructions.** For shared agents, choose **Read team context** (`context:team:read`) and leave personal access off. An owner can require this grant for Notes, Files, Issues and Boards. [Set up Team Context](/docs/agents/team-context) before switching the policy. If both lists apply, team guidance wins. Never copy private text into shared work.

**Optional personal instructions.** To use [Your Context](/docs/agents/your-context), also select **Read your agent context** when creating the token. Filestor will present your Boards instructions before the agent works on a board.

**One token per agent, short-lived.** Give each agent, machine or CI job its own token, with an expiry that covers the work (30 days by default, at most 90). You can then revoke one without stopping the others.

**How the agent gets the token.** The agent calls the [Filestor API](/docs/api) from its shell with `curl`, reading the token from the environment variable `FILESTOR_API_TOKEN`. Never put the token in the prompt, a chat message, an issue, or a file in the repository: anything the agent reads may end up in a log, a commit or a reply.

## Before you start

- The **editor**, **admin** or **owner** role in the workspace that has the board.
- The board the agent will work on: [Run a project on a board](/docs/cookbook/app/run-a-project-on-a-board).
- The coding agent installed on the machine where it runs, with `curl` and `jq` available to it and network access to Filestor.

## Steps

1. **Create the token.** Follow [Create an API token](/docs/cookbook/api/create-a-token) with these choices: the workspace that has the board, a **Token name** that says which agent and machine use it, such as `claude-code-laptop`, the **Board agent** template, and an **Expiry** that covers the work. Copy the token when it's shown; it's shown once.

2. **Give it to the agent's environment.** Set `FILESTOR_API_TOKEN` and `FILESTOR_BASE_URL` (from step 5 of [Create an API token](/docs/cookbook/api/create-a-token)) in the environment the agent starts from, such as your shell before you start the agent, or your CI system's secret store for an agent in CI. Don't write the token into a file inside the repository, where it could be committed.

3. **Tell the agent how to identify itself.** Ask it to send the header `Filestor-Client: claude-code/1.0` (or `codex/1.0`) on every call. The board then shows its work as `via Claude Code` or `via Codex`; any other name shows as `via API`. The header only labels the work; it never changes what the token may do. See "Identify your client" on [Using the API](/docs/api).

4. **Point the agent at the work.** Paste the board instructions into the repository's `CLAUDE.md` or `AGENTS.md`, as in step 4 of [Connect a coding agent](/docs/cookbook/agents/connect-a-coding-agent); they tell the agent how to find, claim, comment on and finish issues. Then tell it the board's key (such as `OPS`) and the issues to take. Every call is in the [Boards API reference](/docs/api/boards). Ask it to use a question comment when it needs a decision from you, so the issue shows **Needs input**. If you created the token on your own account, the question is yours too, and your reply doesn't answer it: reply, then choose **Mark answered**, or let the agent mark it once it has read your reply ([Ask a person a question](/docs/cookbook/agents/ask-a-person-a-question)).

## Check that it worked

- Ask the agent to run this in its own shell. It confirms the token is set without printing it, then lists the boards the token can read:

  ```sh
  test -n "$FILESTOR_API_TOKEN" && echo 'FILESTOR_API_TOKEN is set'
  curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" -H 'Filestor-Client: claude-code/1.0' \
    "$FILESTOR_BASE_URL/api/boards" | jq '.items[] | { key, name }'
  ```

  If the token works, `jq` prints each board it can read, such as `{ "key": "OPS", "name": "Operations" }`.

- After the agent comments on an issue, the comment shows `via Claude Code` (or `via Codex`). The board's activity feed marks its changes the same way, and the issue's card shows `Last change:`, the person's name and `via Claude Code`.
- On the board, the filter **Last worked via: API & agents** and the summary **In progress · last via API & agents** list the issues the agent is working on.
- In **Settings → API Tokens**, the token is listed as active with the permissions you chose.

## If something goes wrong

| What you see | What it means | What to do |
| --- | --- | --- |
| **Board agent** can't be chosen in the form | Your role is viewer | Ask an admin for the editor role, or to create the token for an agent account |
| `401 INVALID_API_TOKEN` | The token wasn't set in the agent's environment, was cut short, expired or was revoked | Check `FILESTOR_API_TOKEN` in the agent's shell; create a new token if it expired |
| `403 INSUFFICIENT_SCOPE` | The agent tried something outside **Board agent**, such as creating a board | Do it yourself in the app, or create a token for that job |
| `403 BOARD_FORBIDDEN` | The token's user can't do that on this board, for example on a restricted board they can't read | Check the user's role and the board's readers |
| The work shows `via API` | The agent didn't send `Filestor-Client`, or sent another name | Ask it to send `claude-code/1.0` or `codex/1.0` |
| The token appeared in a chat, log, issue or commit | It leaked | Revoke it at once (below) and create a new one |

**Revoke the token** when the work is done or if it leaked: in **Settings → API Tokens**, choose **Revoke token** on its row and confirm. From then on it gets `401 INVALID_API_TOKEN`.

## Next

- [Coding agents on boards](/docs/board/agents): the whole setup step by step, with the instructions to paste.
- [Token use cases](/docs/cookbook/api/token-use-cases) for tokens that do other jobs.
- [Boards API reference](/docs/api/boards) for every call the agent can make.
