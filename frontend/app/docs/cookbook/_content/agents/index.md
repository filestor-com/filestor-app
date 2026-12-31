---
order: 1
path: /docs/cookbook/agents
navTitle: Agent Workflows
title: Agent workflows cookbook
description: Run coding agents such as Claude Code and Codex against a Filestor board, so they pick up issues, report progress and link their pull requests while people watch and steer.
---

Recipes for letting a coding agent work a Filestor board: Claude Code, Codex, an MCP client or your own script. The agent finds an issue, claims it, comments as it goes, asks a person when it's stuck, names its pull requests after the issue, and finishes. People see all of it on the board, under the agent's name, and can step in at any point. Each page covers one task, starts with the decisions to make first, and links to the page that owns any step it depends on.

The agent works through the Filestor API with an API token, so these pages build on the [API cookbook](/docs/cookbook/api). Every call is checked against the [API reference](/docs/api/boards).

## Start here

1. Create a token for the agent with the **Board agent** template: [Create an API token](/docs/cookbook/api/create-a-token).
2. Set up the agent's environment, its `Filestor-Client` name and its instructions: [Connect a coding agent](/docs/cookbook/agents/connect-a-coding-agent).
3. Have it work its first issue: [Work an issue end to end](/docs/cookbook/agents/work-an-issue-end-to-end).

## What do you want to do?

Find your goal in the left column and open the page on the right.

### Set up an agent

| I want to… | Go to |
| --- | --- |
| Give a coding agent access to one board | [Connect a coding agent](/docs/cookbook/agents/connect-a-coding-agent) |
| Show the agent's work as **Claude Code**, **Codex** or another tool | [Connect a coding agent](/docs/cookbook/agents/connect-a-coding-agent) |
| Tell the agent how to use the board, in `AGENTS.md` or `CLAUDE.md` | [Connect a coding agent](/docs/cookbook/agents/connect-a-coding-agent) |
| Choose the token's permissions | [Token use cases](/docs/cookbook/api/token-use-cases) |
| Run an agent on a schedule from CI | [Run agents from CI](/docs/cookbook/agents/run-agents-from-ci) |

### Work issues

| I want to… | Go to |
| --- | --- |
| Have the agent pick the most urgent issue and claim it | [Work an issue end to end](/docs/cookbook/agents/work-an-issue-end-to-end) |
| Have the agent report progress, finish, or hand an issue back | [Work an issue end to end](/docs/cookbook/agents/work-an-issue-end-to-end) |
| Have the agent ask a person and wait for the answer | [Ask a person a question](/docs/cookbook/agents/ask-a-person-a-question) |
| Have the agent file new issues it finds | [Create board issues from a script or CI](/docs/cookbook/api/create-issues-from-ci) |
| Have the agent attach a screenshot | [Attach screenshots to issues](/docs/cookbook/api/attach-images) |
| Handle a `409` when someone changed the issue first | [Update issues and move them through your workflow](/docs/cookbook/api/update-issues) |

### Pull requests

| I want to… | Go to |
| --- | --- |
| Show the agent's pull requests on the issue | [Link pull requests to issues](/docs/cookbook/agents/link-pull-requests-to-issues) |
| Let opening and merging a pull request move the issue | [Link pull requests to issues](/docs/cookbook/agents/link-pull-requests-to-issues) |
| Read a pull request's checks and reviews from a script | [Follow pull requests](/docs/cookbook/api/follow-pull-requests) |

### Watch and steer

| I want to… | Go to |
| --- | --- |
| See what agents did on a board | [Review what agents did](/docs/cookbook/agents/review-what-agents-did) |
| Find the issues waiting for a person's answer | [Ask a person a question](/docs/cookbook/agents/ask-a-person-a-question) |
| Report on a board's work from a script | [Report on a board](/docs/cookbook/api/report-on-a-board) |
| Stop an agent from working | [Create an API token](/docs/cookbook/api/create-a-token), section **If something goes wrong**: revoke its token |
