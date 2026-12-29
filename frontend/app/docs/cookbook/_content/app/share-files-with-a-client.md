---
order: 40
path: /docs/cookbook/app/share-files-with-a-client
navTitle: Share Files with a Client
title: Share files with a client
description: Send someone outside the workspace an expiring download link to a file, see which links are active, and revoke a link before it expires.
---

Give someone without a Filestor account a link that downloads one file, for as long as you choose. Links are made in the file's Share dialog, on its **Share link** tab; every active link you made is also listed on **Settings → Account**, card **Public links**.

## Decide first

**A link or an account.** A link lets anyone who has it download the file, without signing in, until it expires or you revoke it. Use it for a few files. For a client who needs to come back to a folder, [invite them as a viewer](/docs/cookbook/app/set-up-a-team-workspace) and give their group read access to that folder instead.

**How long it works.** Pick the shortest that fits. You can't change it after you create the link; create a new link instead.

| **Link expires** | Use it for |
| --- | --- |
| **1 hour** or **1 day** | A file sent during a call, or for someone to grab right away |
| **7 days** (preselected) | Most handovers |
| **30 days** | A deliverable the client will download later |
| **Never** | Only when you'll remember to revoke it |

**What can be shared.** One file per link; a folder can't be shared. The file must be on an R2 or S3 storage root: files on an agent root can't have public links. A link points at the file's path, so the recipient downloads whatever is there when they click, including your later changes. Renaming, moving or deleting the file, or a folder above it, revokes its links for good, even if another file later takes the old name.

**Markdown notes.** For a note, **Publish to web** gives a rendered page instead of a download: see [Publish a notes site](/docs/cookbook/app/publish-a-notes-site).

## Before you start

- The **editor**, **admin** or **owner** role. Viewers can't create links.
- The file on an R2 or S3 root.
- A way to send the link to your client, such as email. Filestor doesn't send it.

## Steps

1. **Open the Share dialog.** In Explorer, select the file and choose **Share** in the selection bar or the preview panel, or right-click it and choose **Share link**. The dialog **Share “…”** opens on its **Share link** tab.

2. **Choose the expiry.** Pick it in **Link expires**.

3. **Create the link.** Choose **Create link**. Filestor copies the link to your clipboard and shows it in **New link — shown once**. If you need it again before you close the dialog, choose **Copy**. Once you close the dialog, the full link can't be shown again.

4. **Send it.** Paste the link into your message to the client. When they open it, they see the file's name, its size and when the link expires, and a **Download** button. They don't see a preview, other files, or anything about your workspace.

## Check that it worked

- Under **Active links** on the same tab, the new link is listed as `Link` and the first characters of its token, with its expiry and download count, such as `Expires … · 0 downloads`.
- Open the link in a private browser window: the page shows the file with **Download**, and the download count goes up once you download it.
- In Explorer's **Table** view, the file's **Shared** column says `1 link`.
- **Settings → Account → Public links** lists the link as a **Share link** with the file's path. Owners and admins see every member's links there, including those of people who have left.

## If something goes wrong

| What you see | What it means | What to do |
| --- | --- | --- |
| No **Share** or **Share link** for the file | You're a viewer, or you selected a folder or several items | Select one file; ask an editor to share it |
| **Public links work on R2 and S3 storage. Files on an agent volume are reachable only to workspace members.** | The file is on an agent root | Copy it to an R2 or S3 root and share the copy |
| **Only editors can create links. Your own active links on this file are listed so you can revoke them.** | You're a viewer now | Ask an editor to create the link |
| **Couldn't copy automatically. Select the link and copy it before closing.** | The browser blocked the clipboard | Select the link in the box and copy it by hand |
| The client sees **This share isn't available** | The link expired, was revoked, or was copied incompletely. The page doesn't say which. | Check **Active links**; create a new link if needed |
| The client's download fails after you renamed, moved or deleted the file | Renaming, moving or deleting revoked the file's links | Create a new link from the file's current location |
| **Create link** fails while the workspace's subscription has lapsed | Creating links needs an active subscription | Fix billing ([Billing](/docs/billing)); revoking still works meanwhile |

### Revoke a link

Revoke a link as soon as the client doesn't need it, or if it went to the wrong person.

1. Open the file's Share dialog. Under **Active links**, choose **Revoke** on the link.
2. In **Revoke share link**, choose **Revoke**. Filestor stops serving the link. A temporary storage URL already issued can still work until it expires. Clients keep any copies they downloaded.

Before replacing a file with private material, [check all links on the destination](/docs/sharing). If you need to keep working while an earlier download URL may still work, start a separate private file.

Or revoke it from **Settings → Account → Public links**, which works even when the file was deleted or the workspace's billing has lapsed. You can revoke links you created; owners and admins can revoke anyone's. **Revoke** appears only on the links you may revoke.

## Next

- [Publish a notes site](/docs/cookbook/app/publish-a-notes-site) to share rendered notes instead of files.
- [Share files](/docs/sharing) in the User Guide.
