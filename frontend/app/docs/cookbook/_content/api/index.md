---
order: 1
path: /docs/cookbook/api
navTitle: API Cookbook
title: API Cookbook
description: Find the recipe for what you want to automate with the Filestor API, one task per page.
---

Task-by-task recipes for automating Filestor with its API from scripts, servers, CI and coding agents. Each page covers one task, starts with the decisions to make before you begin, and links to the page that owns any step it depends on instead of repeating it. Every call on these pages is checked against the [API reference](/docs/api).

## Start here

Every recipe uses an API token and two shell exports, `FILESTOR_BASE_URL` and `FILESTOR_API_TOKEN`. If you don't have a token, [create an API token](/docs/cookbook/api/create-a-token) first. To choose its permissions for a particular job, see [Token use cases](/docs/cookbook/api/token-use-cases).

The recipes use `curl` and `jq`. Requests and responses are JSON; see [Using the API](/docs/api) for errors, idempotency keys, revisions and pagination.

## What do you want to do?

Find your goal in the left column and open the page on the right. Tasks without a dedicated recipe yet link to the API reference.

### Get access

| I want to… | Go to |
| --- | --- |
| Let a script, CI job or coding agent call Filestor | [Create an API token](/docs/cookbook/api/create-a-token) |
| Pick the permissions for a specific automation | [Token use cases](/docs/cookbook/api/token-use-cases) |
| Stop a token from working | [Create an API token](/docs/cookbook/api/create-a-token), section **If something goes wrong** |
| Run a call that answered `ACTION_REAUTH_REQUIRED` (a person approves it in the app) | [Handle approval requests](/docs/cookbook/api/handle-approval-requests) |
| See, rename or revoke my tokens, or find unused and expiring ones | [Manage your API tokens and sessions](/docs/cookbook/api/manage-tokens) |
| Sign out my browser sessions from a script | [Manage your API tokens and sessions](/docs/cookbook/api/manage-tokens) |

### Boards

| I want to… | Go to |
| --- | --- |
| Create a board, or find a board's ID from its key | [Create a board](/docs/cookbook/api/create-a-board) |
| Archive or restore a board | [Create a board](/docs/cookbook/api/create-a-board) |
| File issues from a script or CI without duplicates | [Create board issues from a script or CI](/docs/cookbook/api/create-issues-from-ci) |
| Resend a request safely after a timeout | [Create board issues from a script or CI](/docs/cookbook/api/create-issues-from-ci#when-to-resend-with-the-same-key) |
| Move issues, assign them, change priority, handle a 409 conflict | [Update issues](/docs/cookbook/api/update-issues) |
| Comment on issues, ask and answer questions | [Comment on issues](/docs/cookbook/api/comment-on-issues) |
| Attach a screenshot to an issue | [Attach screenshots to issues](/docs/cookbook/api/attach-images) |
| Report on a board's work, or send a weekly digest | [Report on a board](/docs/cookbook/api/report-on-a-board) |
| Archive old done issues in bulk | [Archive issues](/docs/cookbook/api/archive-issues) |
| Follow the pull requests linked to an issue | [Follow pull requests](/docs/cookbook/api/follow-pull-requests) |

### Files and storage

| I want to… | Go to |
| --- | --- |
| List, download or back up files | [Browse and download files](/docs/cookbook/api/browse-and-download) |
| Upload files or save text files | [Upload files](/docs/cookbook/api/upload-files) |
| Rename, move, copy or delete files, or restore old versions | [Organize files](/docs/cookbook/api/organize-files) |
| Search files, or rebuild a root's search index | [Search files](/docs/cookbook/api/search-files) |
| Connect a bucket as a storage root | [Connect a bucket](/docs/cookbook/api/connect-storage) |

### Sharing and publishing

| I want to… | Go to |
| --- | --- |
| Send someone a link to a file, or revoke links | [Share a file by link](/docs/cookbook/api/share-a-file) |
| Publish notes, set my template, handle or custom domain | [Publish notes](/docs/cookbook/api/publish-notes) |

### Workspace and billing

| I want to… | Go to |
| --- | --- |
| Invite people, or cancel invitations | [Invite teammates](/docs/cookbook/api/invite-teammates) |
| Organize people in groups and give them read access to folders | [Give a group read access to folders](/docs/cookbook/api/groups-and-folder-access) |
| Export the audit log | [Export the audit log](/docs/cookbook/api/export-the-audit-log) |
| Check the subscription and invoices, or change or cancel the plan | [Check billing and the subscription](/docs/cookbook/api/check-billing) |
| Rename the workspace, read members and roles, transfer ownership or delete it | [Manage the workspace](/docs/cookbook/api/manage-the-workspace) |
| Leave or create a workspace | [Manage the workspace](/docs/cookbook/api/manage-the-workspace) |
| Check that my agents are online and up to date | [Check your agents](/docs/cookbook/api/check-your-agents) |
