---
order: 10
path: /docs/cookbook/app/set-up-a-team-workspace
navTitle: Set Up a Team Workspace
title: Set up a team workspace
description: Create a workspace, invite teammates with the right roles, organize them in groups, and let a group read one folder of a restricted storage root.
---

Get a team working in Filestor: a workspace of its own, teammates invited with the right roles, and a group that can read one folder and nothing else on that storage root. Members, invitations and groups are in **Settings → Organization**; folder access is on a folder's **Access** menu item in Explorer.

## Decide first

**A new workspace or the one you have.** When you sign up, Filestor creates a workspace for you, named after you (such as `Ada's Workspace`). Use it, renaming it with **Edit organization name** on the **Team** card, or create another one for the team. Each workspace has its own members, storage, boards and billing.

**Each teammate's role.** The role decides what someone can do everywhere in the workspace:

| Role | Can |
| --- | --- |
| **viewer** | Read files, notes and boards. On a restricted storage root, only the folders their groups are granted. |
| **editor** | Read and write every file, create share links, publish notes and work on board issues. Restricted roots don't limit editors. |
| **admin** | Everything an editor can, plus members, invitations, groups, folder access, storage, integrations, billing and the audit log |
| **owner** | Everything an admin can, plus changing the plan and transferring ownership. A workspace has one owner, and you can't invite one. |

**Whether you need folder access at all.** Groups grant **read** access only, and only to viewers on a storage root that is restricted. Restricting a root hides all of it from viewers except the folders granted to their groups; editors, admins and owners still see everything. So:

| You want | Do this |
| --- | --- |
| Everyone can read everything; some people can change files | Give those people **editor**, the rest **viewer**. No groups needed. |
| Some viewers see only certain folders of a root | Make a group, grant it those folders, and restrict the root (steps 4 and 5) |
| Someone can change only certain folders | Not possible: write access comes from the role and covers every root. Put those files on a root of a workspace of their own. |

**The plan.** Inviting people needs the **Team** plan. New subscriptions cost $10 plus a $1 service charge per person each month, plus applicable tax. The owner and each joined member count. On legacy plans, members and unexpired pending invitations share a 10-seat limit.

## Before you start

- The **admin** or **owner** role. To create a workspace, you need that role in the workspace you're in now.
- At least one storage root, if you want to grant folder access: see [Connect an R2 bucket](/docs/cookbook/app/connect-an-r2-bucket).
- Each teammate's email address.

## Steps

1. **Create the workspace** (skip this to use the one you have). Choose the workspace name at the top of the sidebar, then **Create organization…**. Enter the **Organization name** and choose **Create and switch**. Filestor saves your open work, then opens Home in the new workspace. You are its owner.

2. **Invite your teammates.** Open **Settings → Organization**, or choose **Invite members** at the bottom of the sidebar. On the **Team** card, choose **Invite member**, enter the **Email**, pick the **Role** (**viewer**, **editor** or **admin**; **editor** is preselected) and choose **Send invite**. Repeat for each person. Each invitation appears in the list with **Pending** and the date it expires, 7 days later.

3. **Have them accept.** Each teammate gets an email with **Accept invitation**. The link opens a page where they choose **Join** and the workspace's name if they already have a Filestor account, or fill in **Name**, **Password** and **Confirm password** and choose **Accept & Join** (or **Continue with Google**, where offered). Once they join, their row shows **Active**. To change someone's role later, pick it in their row's **Role** list; it changes at once.

4. **Make a group.** On **Settings → Organization**, under **Groups**, choose **Add group**, enter a **Name** such as `Clients` and choose **Create group**. Expand the group, pick a person in **Add member…** and choose **Add**. Repeat for each member.

5. **Give the group read access to a folder.** In Explorer, right-click the folder (or open its menu) and choose **Access**. The dialog shows the storage root and the folder's path.
   - Tick the group. It then reads **can read this path**.
   - Tick **Restrict this storage root to group access**, if it isn't already. This applies to the whole root, not just this folder.
   - Choose **Save access**.

   You can also grant from the group: under **Storage root access**, choose **Grant access**, pick the **Storage root** and the **Folder**, and choose **Grant access**. The root still has to be restricted for the grant to have any effect.

## Check that it worked

- **Settings → Organization** lists every teammate as **Active** with the role you chose, and the group shows its members and its root, such as `1 member · 1 root`.
- In Explorer, the folder's **Access** dialog shows the group with **can read this path**, and the Share dialog's **Access** tab says **The volume is restricted: viewers open it only through a group grant; editors and above see everything.**
- Ask a viewer in the group to open Files: they see the granted folder (and the folders above it, so they can reach it), and nothing else on that root.

## If something goes wrong

| What you see | What it means | What to do |
| --- | --- | --- |
| No **Create organization…** in the workspace menu | Your role in the current workspace is below admin | Switch to a workspace where you're an admin or owner, or ask its owner |
| **Inviting members isn't available on the Individual plan.** | The workspace is on the Individual plan | The owner chooses **Upgrade to Team** in **Settings → Billing** ([Billing](/docs/billing)) |
| The teammate sees **This workspace is on the Individual plan, which has room for one member. Ask its owner to switch to Team, then accept the invitation again.** | The workspace moved to Individual after you invited them | The owner chooses **Upgrade to Team** in **Settings → Billing**; the same invitation then works |
| **Your Team plan is limited to 10 members. Remove a teammate or cancel a pending invitation before inviting another.** | A legacy Team plan has 10 members and unexpired pending invitations combined | **Cancel** invitations nobody will accept, or **Remove** a member |
| **User is already a member of this organization** or **User is already invited to this organization** | The person is in the list already | Check the list; to send a fresh invitation, **Cancel** the old one first |
| The teammate sees **This invitation has expired. Ask the workspace owner to send a new one.** | Invitations last 7 days | In **Settings → Organization**, the invitation shows **Expired**: choose **Resend**. They get a new link that lasts 7 days, and the old one is canceled |
| `This invitation was sent to … You're signed in as …` | They opened it signed in as someone else | Sign out, then open the link again and sign in with the invited email |
| A viewer still sees the whole root | The root isn't restricted | Open **Access** on the folder and tick **Restrict this storage root to group access** |
| A viewer sees nothing on the root | Their group has no grant covering the folder, or they're not in the group | Check the group's **Members** and **Storage root access** |
| **No groups are selected for this path. Viewers will not see it after the root is restricted.** | You restricted the root without ticking a group | Tick the group, or accept that viewers won't see this path |
| A member in the group can change the folder's files | Their role is **editor** or above; grants never limit those roles | Make them a **viewer** if they should only read |

**Removing someone** takes effect at once and asks for no confirmation: choose **Remove** in their row. Their API tokens for the workspace stop working too.

## Next

- [Connect an R2 bucket](/docs/cookbook/app/connect-an-r2-bucket) if the workspace has no storage yet.
- [Run a project on a board](/docs/cookbook/app/run-a-project-on-a-board): a board can be restricted to the groups you made here.
- [Permissions](/docs/permissions) for roles and access in more detail.
