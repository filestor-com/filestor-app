import { DocsArticle, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";
import { GuideContents } from "@/app/docs/_components/guide-contents";

export const metadata = {
  title: "Notes overview - Filestor Docs",
};

export default function NotesOverview() {
  return (
    <DocsArticle
      title="Notes overview"
      description="Write Markdown, connect related notes and publish selected pages from your storage."
    >
      <P>
        A vault is a storage volume you open in <InlineLink href="/notes">Notes</InlineLink>.
        Choose <UiPath>Add vault…</UiPath> under Notes or <UiPath>Open as vault</UiPath> on
        a volume under Files. Both views use the same files, so an edit to a Markdown note
        also changes the file you see in Explorer.
      </P>
      <H2 id="write">Write and share</H2>
      <P>
        Choose a note to edit it. Use split view to see a preview as you type and check
        for <UiPath>Saved</UiPath> before leaving. To share a note outside the workspace,
        editors, admins and owners can publish a page from R2 or S3. Anyone with the page
        URL can read it, so check the note and its attachments first.
      </P>
      <GuideContents overview="/docs/notes/overview" />
    </DocsArticle>
  );
}
