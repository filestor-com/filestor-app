import { DocsArticle, GuideList, H2, InlineLink, P } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Permissions - Filestor Docs",
};

export default function PermissionsGuide() {
  return (
    <DocsArticle
      title="Permissions"
      description="Choose roles, manage invitations and grant groups access to files and folders."
    >
      <H2 id="roles">Roles</H2>
      <P>
        Owners and admins manage workspace access from{" "}
        <InlineLink href="/settings/organization">Settings → Organization</InlineLink>. A member&apos;s role
        decides what they can do. Group grants limit which files viewers can read on restricted roots.
      </P>
      <GuideList>
        <li>Owners control billing, workspace ownership, and all admin settings.</li>
        <li>Admins can manage roots, members, groups, and most workspace settings.</li>
        <li>Editors can read and write files in every root.</li>
        <li>
          Viewers can read every open root. On a root restricted to group access they see only the
          folders and files granted to their groups.
        </li>
      </GuideList>

      <H2 id="members">Members</H2>
      <GuideList>
        <li>
          Owners and admins can invite teammates by email. Choose Invite members at the bottom of the
          sidebar to open the invite form in{" "}
          <InlineLink href="/settings/organization">Settings → Organization</InlineLink>. Inviting
          needs the Team plan.
        </li>
        <li>
          While a workspace is on the Individual plan, nobody can accept an invitation to it, even one
          sent while it was on Team. The invitation stays pending and works again once the owner
          switches back to Team.
        </li>
        <li>Choose the role before sending the invite.</li>
        <li>
          Invitations last 7 days. Choose Resend on an expired invitation to send a new link.
          On per-seat plans, billing starts when the person joins. On legacy Team plans,
          unexpired pending invitations count toward the 10-member limit.
        </li>
        <li>
          A workspace has one owner, so the invite form offers viewer, editor and admin. To make a
          member the owner, the owner chooses Transfer Ownership on their row in{" "}
          <InlineLink href="/settings/organization">Settings → Organization</InlineLink> and confirms
          with their password; the previous owner becomes an admin.
        </li>
        <li>
          Open the newest invitation email and join with the invited account. If an unused link
          has expired or been canceled, ask a manager to send another. If you already joined,
          sign in and choose the workspace in the sidebar.
        </li>
        <li>
          Owners and admins can change a member&apos;s role in Settings → Organization. Check your
          role under <InlineLink href="/settings/organization">Settings → Organization</InlineLink> in Team. Reload
          after a role change if the controls still reflect the old role.
        </li>
        <li>
          Removing a member ends their access to that workspace. Their other memberships stay
          intact. To return, they need a new invitation and receive the role on that invitation.
        </li>
        <li>
          To join, create or switch workspaces, see <InlineLink href="/docs/workspaces">Workspaces</InlineLink>.
        </li>
      </GuideList>

      <H2 id="access">Access</H2>
      <GuideList>
        <li>
          Every workspace member can list, preview and download files in an open root, even with
          no group grants. Before storing sensitive files, choose a restricted root and review
          which groups should have access. Editors, admins and owners can still read every root.
        </li>
        <li>
          Owners and admins create groups in{" "}
          <InlineLink href="/settings/organization">Settings → Organization</InlineLink>, then choose
          Access in a folder&apos;s, file&apos;s or note&apos;s context menu, or Manage access on the
          Access tab of the Share dialog, to restrict the root and pick the groups that can read a
          path.
        </li>
        <li>
          Group grants give viewers read access only. A root grant covers all descendants.
          A folder grant covers everything beneath it. A grant on one file does not include
          its siblings. In Access, check which groups can read this path and which can read
          via a parent folder. Removing one grant leaves any others in effect.
        </li>
        <li>
          After the last grant is removed, new preview and download requests are denied.
          A preview already loaded may remain visible until Explorer refreshes and leaves the
          folder. Close the viewer and refresh to check access. Restoring the grant lets the
          viewer reopen the file.
        </li>
      </GuideList>

      <H2 id="sessions">Sessions and passwords</H2>
      <GuideList>
        <li>
          If your session expires while saving, sign back in to the same account and check the
          active workspace. Verify the file before repeating an action whose result was unclear.
        </li>
        <li>
          For a password account, open <InlineLink href="/settings/account">Settings → Account</InlineLink>{" "}
          and choose Change password. Enter your current password and a different new one.
          Leave Sign out of other devices checked to end other sessions.
        </li>
        <li>
          If you cannot sign in, choose Forgot password? on the login page and use the link
          in the reset email. Resetting the password leaves existing sessions active.
          Revoke all API tokens is a separate choice.
        </li>
      </GuideList>
    </DocsArticle>
  );
}
