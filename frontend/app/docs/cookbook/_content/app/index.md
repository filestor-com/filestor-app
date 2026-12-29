---
order: 1
path: /docs/cookbook/app
navTitle: App Cookbook
title: App Cookbook
description: Find the recipe for what you want to do in Filestor's web app, one complete task per page.
---

Task-by-task recipes for using Filestor in the browser: connecting storage, sharing and recovering files, publishing notes, running a board and bringing in a coding agent. Each page covers one job from start to finish, starts with the decisions to make before you begin, and links to the page that owns any step it depends on instead of repeating it. To automate the same jobs from scripts or CI, use the [API Cookbook](/docs/cookbook/api).

## Start here

1. Sign in and open your workspace. Filestor creates one for you when you sign up; [Getting started](/docs/getting-started) walks through the first visit.
2. Connect storage. Files, notes and boards all live on a storage root: [connect an R2 or S3 bucket](/docs/cookbook/app/connect-an-r2-bucket), or [serve a folder from your computer](/docs/cookbook/app/serve-a-folder-from-your-computer).
3. Bring in your team: [set up a team workspace](/docs/cookbook/app/set-up-a-team-workspace).
4. Find your next task below.

## What do you want to do?

Find your goal in the left column and open the page on the right. Tasks without a recipe link to the User Guide page that covers them.

### Workspace and people

| I want to… | Go to |
| --- | --- |
| Create a workspace for my team and invite people | [Set up a team workspace](/docs/cookbook/app/set-up-a-team-workspace) |
| Let a group of people read only certain folders | [Set up a team workspace](/docs/cookbook/app/set-up-a-team-workspace) |
| Change someone's role, remove a member or transfer ownership | User Guide: [Permissions](/docs/permissions) |
| Change the plan, payment method or see invoices | User Guide: [Billing](/docs/billing) |

### Storage

| I want to… | Go to |
| --- | --- |
| Add a Cloudflare R2 or Amazon S3 bucket | [Connect an R2 or S3 bucket](/docs/cookbook/app/connect-an-r2-bucket) |
| Browse files on my own computer from Filestor | [Serve a folder from your computer](/docs/cookbook/app/serve-a-folder-from-your-computer) |
| Install the agent on Linux, or install it by hand | User Guide: [Install the Filestor agent on Linux](/docs/agents/linux) |
| Set up, rotate or disable an agent's Cloudflare Tunnel | User Guide: [Direct downloads via Cloudflare Tunnel](/docs/agents/tunnel) |
| Understand storage roots, CORS and versioning | User Guide: [Connect storage](/docs/storage) |

### Files

| I want to… | Go to |
| --- | --- |
| Upload, move, rename or organize files | User Guide: [Browse and manage files](/docs/explorer) |
| Find a file by name or content | User Guide: [Search](/docs/search) |
| Send a client a download link that expires | [Share files with a client](/docs/cookbook/app/share-files-with-a-client) |
| See or revoke the links I've shared | [Share files with a client](/docs/cookbook/app/share-files-with-a-client), section **If something goes wrong** |
| Get back a file someone saved over or deleted | [Recover a deleted or overwritten file](/docs/cookbook/app/recover-a-deleted-or-overwritten-file) |

### Notes and publishing

| I want to… | Go to |
| --- | --- |
| Write notes, link them and use Kanban, calendar or drawing notes | User Guide: [Notes guide](/docs/notes) |
| Publish notes as a public site with my own domain | [Publish a notes site](/docs/cookbook/app/publish-a-notes-site) |
| Change the look of my published pages, or unpublish one | User Guide: [Publish notes](/docs/publishing) |
| Fix a custom domain that won't verify or route | User Guide: [Custom domains](/docs/custom-domains) |

### Boards and agents

| I want to… | Go to |
| --- | --- |
| Track a project's issues on a board | [Run a project on a board](/docs/cookbook/app/run-a-project-on-a-board) |
| Show GitHub pull requests on the issues they belong to | [Run a project on a board](/docs/cookbook/app/run-a-project-on-a-board) |
| Let Claude Code or Codex work on a board's issues | [Give a coding agent access](/docs/cookbook/app/give-a-coding-agent-access) |
| Create a token for a script or CI job | API Cookbook: [Create an API token](/docs/cookbook/api/create-a-token) |

### Something isn't working

| I want to… | Go to |
| --- | --- |
| Fix sign-in, preview, upload, agent or publishing problems | [Troubleshooting](/docs/troubleshooting) |
