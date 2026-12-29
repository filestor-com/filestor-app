import { DocsArticle, GuideSteps, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Organization - Filestor Docs",
};

export default function OrganizationGuide() {
  return (
    <DocsArticle
      title="Organization"
      description="Check team membership and manage the name, invitations and groups for the active workspace."
    >
      <P>
        In <InlineLink href="/settings/organization">Settings → Organization</InlineLink>, check
        the workspace name and the roles listed under <UiPath>Team</UiPath>. Owners and admins
        can choose <UiPath>Edit organization name</UiPath>, enter a name, then choose{" "}
        <UiPath>Save organization name</UiPath>.
      </P>
      <H2 id="invite">Invite a teammate</H2>
      <GuideSteps>
        <li>As an owner or admin on the Team plan, choose <UiPath>Invite member</UiPath>.</li>
        <li>
          Enter the email address and choose viewer, editor or admin. Check{" "}
          <InlineLink href="/docs/permissions#roles">what the role allows</InlineLink> first.
        </li>
        <li>
          Choose <UiPath>Send invite</UiPath>. Use <UiPath>Cancel</UiPath> to withdraw a pending
          invitation or <UiPath>Resend</UiPath> to send a fresh link after it expires.
        </li>
      </GuideSteps>
      <P>
        Only the owner can choose <UiPath>Transfer Ownership</UiPath> on an existing member&apos;s
        row. The previous owner becomes an admin after confirmation.
      </P>
      <H2 id="groups">Give a group access</H2>
      <P>
        Under <UiPath>Groups</UiPath>, choose <UiPath>Add group</UiPath>, enter its name and
        choose <UiPath>Create group</UiPath>. Expand the group to add members. Use{" "}
        <UiPath>Storage root access</UiPath> for a whole root or{" "}
        <InlineLink href="/docs/permissions#access">grant access to a folder</InlineLink> for a
        smaller set of files. Group grants give viewers read access.
      </P>
    </DocsArticle>
  );
}
