import { DocsArticle, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";
import { GuideContents } from "@/app/docs/_components/guide-contents";

export const metadata = {
  title: "Files overview - Filestor Docs",
};

export default function FilesOverview() {
  return (
    <DocsArticle
      title="Files overview"
      description="Use Explorer to work with files in cloud buckets and folders on your own machines."
    >
      <P>
        Open <InlineLink href="/explorer">Explorer</InlineLink> or select a volume under{" "}
        <UiPath>Files</UiPath> in the sidebar. Each volume starts at a storage root, such as
        a folder on an enrolled machine. The folder header shows the provider and your access.
      </P>
      <H2 id="share">Choose how to share a file</H2>
      <P>
        Send a folder&apos;s browser address to a teammate who already has access. If a viewer
        needs access to a restricted folder, ask an owner or admin to check{" "}
        <InlineLink href="/docs/permissions#access">group permissions</InlineLink>. For someone
        outside the workspace, use a public link on supported storage and choose an expiry.
      </P>
      <GuideContents overview="/docs/files" />
    </DocsArticle>
  );
}
