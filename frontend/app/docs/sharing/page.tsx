import { DocsArticle, GuideList, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Share files - Filestor Docs",
};

export default function SharingGuide() {
  return (
    <DocsArticle
      title="Share files"
      description="Create public download links for individual files, choose expiration behavior, and revoke links later."
    >
      <H2 id="create-link">Create a link</H2>
      <GuideList>
        <li>Open <InlineLink href="/explorer">Explorer</InlineLink>, or a folder under Files in the sidebar.</li>
        <li>Select a file and choose Share in the selection bar or the preview panel, or Share link in its context menu. The Share dialog opens on its Share link tab.</li>
        <li>Pick when the link expires (7 days by default), create it, and copy it: the full link is shown only once.</li>
      </GuideList>

      <H2 id="expiry">Expiry</H2>
      <P>
        Share links can expire, and expired links stop resolving without exposing file details.
        Seven days starts when the link is created. Choose Never to keep it active until
        revocation or a change of location. To renew an expired link, create a new one.
        Choose the shortest practical expiration window for external sharing.
      </P>

      <H2 id="revoke">Revoke</H2>
      <P>
        A link points to the current file at that path. Saving new contents there keeps
        the link active. This includes restoring an older S3 version and replacing
        the destination through an API upload, rename or move. The destination’s
        links still work even when the source’s links are revoked. Explorer refuses
        these same-name cloud replacements.
      </P>
      <P>
        Revoke links before replacing a file with private material.
        Revoking stops new requests through Filestor. It cannot recall downloaded copies
        or immediately cancel a temporary download URL already issued by storage.
      </P>
      <GuideList>
        <li>Return to the same file and open the Share dialog. Its Share link tab lists the file&apos;s links under Active links. (The Access tab shows who in the workspace can open the file.)</li>
        <li>Revoke any link that should stop working before its expiration time. Editors see every link on the file; you can revoke your own, and owners and admins can revoke anyone's. If you can no longer edit, the dialog still lists your own links so you can revoke them.</li>
      </GuideList>
      <P>
        Renaming, moving or deleting a file, or a folder above it, revokes its share links and
        published pages. They stay revoked even if another file later takes the old name, or
        the deleted file is brought back; create a new link from the file&apos;s current location.
      </P>
      <H2 id="public-links">Manage public links</H2>
      <P>
        Open <InlineLink href="/explorer/public-links">Files → public links</InlineLink> to
        see your active download links. Use the arrow beside <UiPath>public links</UiPath> to
        show or hide shortcuts. Select a file name to jump to its link in the list.
        Check the file path, link prefix, expiration and
        download count. Choose <UiPath>Revoke</UiPath> and confirm to stop sharing that link.
        Owners and admins can also revoke links from other and former members.
      </P>
      <P>
        You can revoke links even when billing has lapsed. For a note published to the web,
        open <InlineLink href="/docs/publishing#published-pages">Notes → published pages</InlineLink>.
      </P>
    </DocsArticle>
  );
}
