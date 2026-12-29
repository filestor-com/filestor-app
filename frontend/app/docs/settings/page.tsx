import { DocsArticle, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";
import { GuideContents } from "@/app/docs/_components/guide-contents";

export const metadata = {
  title: "Settings overview - Filestor Docs",
};

export default function SettingsGuide() {
  return (
    <DocsArticle
      title="Settings overview"
      description="Open your account menu to return to the workspace, change settings, get help or sign out."
    >
      <P>
        Select your avatar at the top right. Choose a section such as <UiPath>Account</UiPath>
        {" "}to open Settings. You can then switch sections using the list on the Settings page.
        The menu shows the options available to you in the current workspace.
      </P>
      <H2 id="everyone">Available to every member</H2>
      <P>
        Open <InlineLink href="/settings/account">Account</InlineLink> for sign-in and security,{" "}
        <InlineLink href="/settings/organization">Organization</InlineLink> to check membership,
        or <InlineLink href="/settings/publishing">Publishing</InlineLink> for your publishing profile.
      </P>
      <H2 id="workspace">For workspace owners and admins</H2>
      <P>
        Check the workspace name in the sidebar before changing{" "}
        <InlineLink href="/settings/storage">Storage</InlineLink>,{" "}
        <InlineLink href="/settings/integrations">Integrations</InlineLink> or{" "}
        <InlineLink href="/settings/billing">Billing</InlineLink>. You can also open the{" "}
        <InlineLink href="/settings/audit-log">Audit log</InlineLink> to review workspace changes.
      </P>
      <H2 id="admin">Platform administration</H2>
      <P>
        Only Filestor platform administrators see <InlineLink href="/settings/admin">Admin</InlineLink>.
        It controls agent releases and audit log retention across workspaces.
      </P>
      <GuideContents overview="/docs/settings" />
    </DocsArticle>
  );
}
