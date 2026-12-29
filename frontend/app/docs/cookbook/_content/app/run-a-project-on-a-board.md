---
order: 70
path: /docs/cookbook/app/run-a-project-on-a-board
navTitle: Run a Project on a Board
title: Run a project on a board
description: Create a board, file and move issues, assign them, discuss them with comments, questions and images, and show GitHub pull requests on the issues they belong to.
---

Track a project's work as issues on a board, from the first issue to the pull request that finishes it. Boards are under **Board** in the sidebar; GitHub is connected in **Settings → Integrations**.

## Decide first

**Who can read the board.** You choose this when you create the board, and the app has no setting to change it later.

| **Who can read it** | Who sees the board |
| --- | --- |
| **Everyone in the workspace** | Every member, viewers included |
| **Editors, managers and the groups you choose** | Editors, admins and owners, plus viewers in the groups you tick under **Groups that can read this board** |

Whatever you choose, only editors, admins and owners can create, edit, move, assign and comment on issues. Viewers only read.

**The key.** The board's **Key** starts every issue key: a board keyed `OPS` numbers its issues `OPS-1`, `OPS-2` and so on. It's 2–10 uppercase letters or digits, starting with a letter, unique in the workspace, and **it can't be changed later**. Pick something short that people will type in branch names.

**Where its data is stored.** A board keeps its issues, comments and images in an R2 storage root, under `.filestor/boards/` in that bucket. The root can't be removed while a board uses it. If the workspace has no R2 root yet, [connect an R2 bucket](/docs/cookbook/app/connect-an-r2-bucket) first.

**Columns.** Every board starts with five columns, one for each status category: **Backlog**, **Todo**, **In progress**, **Done** and **Canceled**. An admin or owner can add, rename, reorder and remove columns later in **Board settings → Columns**, each in one of those categories, and choose the sort and filters the board opens with in **Board settings → Default view** ([Boards and issues](/docs/board)).

**Pull requests.** Connecting a GitHub account is all it takes: a pull request whose branch or title names an issue key appears on that issue, for everyone who can read the board. There's no per-board repository setting, and boards don't import GitHub issues.

## Before you start

- To create the board and connect GitHub: the **admin** or **owner** role in the workspace ([Permissions](/docs/permissions)). To work on issues: **editor** or above.
- An R2 storage root in the workspace ([Connect an R2 bucket](/docs/cookbook/app/connect-an-r2-bucket)).
- For pull requests: a GitHub account or organization where you can install a GitHub App. If you install it on an organization you don't own, an owner of that organization must approve it.

## Steps

### Create the board

1. In the sidebar, select an R2 storage under **Board** and choose **New → Create board**. The **+** beside **Board** connects another storage.
2. In **Create board**, enter a **Name**. Filestor suggests a **Key** from it; change it now if you want another.
3. Under **Who can read it**, choose **Everyone in the workspace**, or **Editors, managers and the groups you choose** and tick the groups.
4. Under **Where its data is stored**, choose the R2 root.
5. Choose **Create board**. Filestor opens the new board.

### File issues

1. Choose **Create issue** in the board's header, or **Add issue** at the top of a column when the board shows columns.
2. Enter a **Title**, and optionally a **Description (optional)**, a **Status** (**Todo** unless you started from a column) and a **Priority** (**None**, **Urgent**, **High**, **Medium** or **Low**).
3. Choose **Create issue**. A banner says `Created OPS-1.` with **Open issue**.

The dialog has no assignee, due date or image upload; set those on the issue's page.

### Move issues through the states

Switch **Layout** between **List** and **Board**. On **Board**, each state is a column. Move an issue in any of these ways:

| Where | How |
| --- | --- |
| A column | Drag the card to another column. Dropping between cards works when the sort is **Board order**. |
| A card's menu | **Move to Done** (or any other state), **Move up**, **Move down** |
| The issue's page | The **Status** field |

A pull request can also move an issue: see the GitHub steps below.

### Assign and schedule

Open the issue (choose its card, or **Open issue**). In the side panel, set **Assignee**, **Priority** and **Due date**; each saves as soon as you change it. Only editors, admins and owners can be assigned. To change the **Title** or **Description**, choose **Edit** beside it, then **Save**.

### Discuss with comments and questions

1. On the issue's page, under **Comments**, write in **Add a comment** and choose **Post comment**.
2. To ask something that blocks the work, tick **Ask as a question (shows as Needs input until answered)** and choose **Post question**. The comment is marked **Question · open**, and the issue's card shows **Needs input**.
3. The question is answered when someone other than the asker replies, or when any editor, admin or owner chooses **Mark answered** on it. It then reads **Question · answered by** and the person's name.

An issue has one open question at a time: asking a new one marks the old one **Question · replaced by a newer question**. Questions don't send notifications, so tell the person you're asking. To find every issue waiting for an answer, use the **Needs input** filter.

You can **Edit** or **Remove my comment** on your own comments. Admins and owners can **Redact comment** on anyone's. A removed comment reads **Comment removed** for everyone and can't be restored.

### Add images

In the comment box or while editing the **Description**, choose **Add image** or paste an image. PNG, JPEG and WebP images up to 10 MiB each are accepted. Filestor re-encodes each one and removes its location and other metadata, then inserts it into the text when it shows **Ready · inserted**. Posting waits until every image is ready or removed.

### Show pull requests on issues

1. Open **Settings → Integrations** and choose **Connect GitHub account**.
2. Choose **Continue to GitHub**. On GitHub, install the Filestor app and choose the repositories it may read, then come back to Filestor.
3. On **Repository access**, check the repositories and choose **Continue**, then **Done**. The account is listed as **Active**.
4. Name the issue key in each pull request's branch or title, such as the branch `ada/ops-42-retry-upload` or the title `OPS-42: retry failed uploads`. Upper or lower case both work; the key must stand alone, so `OPS-421` doesn't match `OPS-42`.

When a pull request names a key, it appears under **Pull requests** on that issue, with its state (**Open**, **Draft**, **Merged** or **Closed**) and checks. It also moves the issue forward: an open or draft pull request moves it to **In progress**, and a merged one moves it to **Done** (the first column of that category, unless the issue is already in one). It never moves an issue backward or out of **Done** or **Canceled**, and if someone changes the status by hand afterwards, their change stands.

## Check that it worked

- The board is under **Board** in the sidebar, and its issues carry keys such as `OPS-1`.
- Each issue sits in the column of its status, and its card shows its priority and assignee (or **Unassigned**).
- An issue with an open question shows **Needs input**.
- After you open a pull request that names an issue key, the issue shows it under **Pull requests**, and its card shows a summary such as `1 PR · 1 open`. Changes on GitHub appear after a refresh.

## If something goes wrong

| What you see | What it means | What to do |
| --- | --- | --- |
| No **Create board** action | Only admins and owners create boards | Ask an admin or owner |
| **A board's issues, comments and images are kept in an R2 root. Add one under Storage, then create the board.** | The workspace has no R2 root | [Connect an R2 bucket](/docs/cookbook/app/connect-an-r2-bucket), then create the board |
| **This workspace already uses this key. Choose another key.** | Keys must be unique and unreserved in the workspace | Choose another key |
| **This workspace has reached its limit of 100 boards.** | Archived boards count toward the workspace limit. | Use an existing board. If a board is no longer needed, an admin or owner can archive it, then type its key in **Board settings** and choose **Delete board**. This permanently removes its issues, comments, images and linked repositories. |
| **This board has reached its limit of 10,000 issues.** | Each board has its own limit, including archived issues. | Create the issue on another board with space. |
| **This board is archived. Its issues are read-only.** | An admin archived the board | An admin or owner opens **Board settings** and chooses **Restore board** |
| **You don't have permission to do that on this board.** | Viewers can read but not change issues | Ask an admin to make you an editor |
| **That member can no longer be assigned. Choose someone else.** | The person left the workspace or became a viewer | Assign an editor, admin or owner |
| **Image attachments are not enabled.** | You pasted into a field without image upload (the **Create issue** dialog, or a comment you're editing), or uploads are off on this server | Add images on the issue's page, in a new comment or the **Description** |
| `photo.gif isn't a PNG, JPEG or WebP image.` or `… is over 10 MiB.` | The image type or size isn't accepted | Convert or shrink the image |
| A pull request doesn't appear on its issue | Its branch and title don't name the key as a whole word, the repository isn't one the GitHub app can read, or the pull request was opened before the account was connected | Rename the branch or title, or add the repository under the account's **Manage access on GitHub ↗** |
| **Installation requested** after connecting GitHub | An owner of the GitHub organization must approve the app | Connect again once they have |
| **GitHub isn't set up for this Filestor deployment.** | The server has no GitHub App configured | Ask the operator of your Filestor server |

## Next

- [Give a coding agent access](/docs/cookbook/app/give-a-coding-agent-access) to let Claude Code or Codex work on the board's issues.
- [Permissions](/docs/permissions) to make the groups a restricted board can be shared with.
