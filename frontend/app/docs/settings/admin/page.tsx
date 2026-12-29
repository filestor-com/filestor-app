import { DocsArticle, GuideList, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Admin - Filestor Docs",
};

export default function AdminGuide() {
  return (
    <DocsArticle
      title="Admin"
      description="Filestor platform administrators manage Local Drive Agent releases and audit log retention here."
    >
      <P>
        Only platform administrators see <InlineLink href="/settings/admin">Settings → Admin</InlineLink>.
        If you manage a workspace, use <InlineLink href="/docs/settings/organization">Organization</InlineLink>
        {" "}for members and <InlineLink href="/docs/settings/storage">Storage</InlineLink> for enrolled agents.
      </P>
      <H2 id="releases">Review agent releases</H2>
      <P>
        Under <UiPath>Agent releases</UiPath>, check the version, channel, operating system
        and architecture for each published build. Agents check for newer releases that match
        their platform and channel.
      </P>
      <GuideList>
        <li>
          Under <UiPath>Import release</UiPath>, paste the signed agent release manifest.
          Review each target and signature status before publishing.{" "}
          <UiPath>Already published</UiPath> marks builds already on the list.
        </li>
        <li>
          For a single signed build, use <UiPath>Publish one release</UiPath>. Check that
          the fields match the signed release before choosing <UiPath>Publish release</UiPath>.
        </li>
      </GuideList>
      <H2 id="retention">Set audit log retention</H2>
      <P>
        Under <UiPath>Audit log retention</UiPath>, review the current period. This setting
        applies to every workspace. Shortening it makes older events eligible for deletion.{" "}
        <InlineLink href="/docs/cookbook/api/export-the-audit-log">Export any history you need</InlineLink>
        {" "}before changing it. Enter 7 to 3,650 in <UiPath>Retention days</UiPath> and choose <UiPath>Save</UiPath>.
      </P>
    </DocsArticle>
  );
}
