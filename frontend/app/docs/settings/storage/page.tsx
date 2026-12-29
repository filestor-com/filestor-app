import { DocsArticle, GuideList, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Storage - Filestor Docs",
};

export default function StorageSettingsGuide() {
  return (
    <DocsArticle
      title="Storage"
      description="Add storage to a workspace, check an existing connection and understand what happens when you remove it."
    >
      <P>
        Owners and admins can open <InlineLink href="/settings/storage">Settings → Storage</InlineLink>.
        Under <UiPath>Connected storage</UiPath>, find the root by its display name and check
        the provider before making changes.
      </P>
      <H2 id="add">Choose a provider</H2>
      <GuideList>
        <li>
          For a bucket, choose <UiPath>Cloudflare R2</UiPath> or <UiPath>Amazon S3</UiPath>
          {" "}under <UiPath>Add storage</UiPath>. Follow <InlineLink href="/docs/storage">Connect storage</InlineLink>
          {" "}for the fields and browser access checks. Boards and issue databases require R2.
        </li>
        <li>
          For a folder on a computer, choose <UiPath>Local Drive Agent</UiPath>. Check{" "}
          <UiPath>Enrolled agents</UiPath> before enrolling the machine again. See the{" "}
          <InlineLink href="/docs/agents">Agents overview</InlineLink> for setup.
        </li>
      </GuideList>
      <H2 id="remove">Disconnect a root</H2>
      <P>
        Choose <UiPath>Remove</UiPath> beside the root and review the warning. You can cancel
        here. A board or issue database that still uses the root blocks removal.
      </P>
      <P>
        Confirming leaves the underlying files in storage. Members lose access through that
        root, public file links stop working, and Filestor removes the root&apos;s group grants
        and search results. Reconnecting the same bucket later requires setting up access and
        sharing again.
      </P>
    </DocsArticle>
  );
}
