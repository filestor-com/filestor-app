import { DocsArticle, GuideList, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Publish notes - Filestor Docs",
};

export default function PublishingGuide() {
  return (
    <DocsArticle
      title="Publish notes"
      description="Publish Markdown notes to public pages, manage pretty URLs, configure site styling, and remove public access."
    >
      <H2 id="publish">Publish a note</H2>
      <P>
        Editors, admins and owners can publish from R2 or S3. Never is the default so
        long-lived pages can stay online. For temporary access, set a deadline before
        publishing. Each existing page keeps its own deadline.
      </P>
      <GuideList>
        <li>Open <InlineLink href="/notes">Notes</InlineLink>.</li>
        <li>Open the Markdown note you want to share and choose <UiPath>Publish</UiPath> in its header, or <UiPath>Publish to web…</UiPath> in its menu in the sidebar. The Share dialog opens on its <UiPath>Publish to web</UiPath> tab.</li>
        <li>Choose when the link expires (<UiPath>Never</UiPath> by default), then choose <UiPath>Publish</UiPath>.</li>
        <li>
          Copy the secret link now. It appears only once. You can copy the pretty URL
          from this tab or later from Published pages in{" "}
          <InlineLink href="/settings/publishing">Settings → Publishing</InlineLink>.
        </li>
        <li>
          Find your pages under <UiPath>Your live pages</UiPath> in the dialog or{" "}
          <UiPath>Published</UiPath> in the sidebar. The <UiPath>Published</UiPath> badge
          on a note also reflects your own pages.
        </li>
      </GuideList>
      <P>
        Publishing is for Markdown notes on cloud storage roots. Agent-backed notes cannot be
        published because public pages need storage that Filestor can serve without the agent session.
      </P>

      <P>
        Anyone with a page URL can read it without signing in. A page follows the note
        at its current path. The server can reuse the previous text and its attachment
        references for up to 30 seconds. Refresh after that interval to see edits.
        Readers can view linked images and open other eligible files linked from the note.
        Removing a link stops new access through that page after the refresh, as long as
        no other reference to the file remains. The stored file stays in place.
      </P>
      <P>
        Other members may have published this note, even if your list is empty. Edits
        and replacement files at the same path can appear on their pages too. Before
        adding private content, ask a workspace owner or admin to check Public links in{" "}
        <InlineLink href="/settings/account#public-links">Settings → Account</InlineLink>{" "}
        and revoke every affected page and share link. You can also start a separate
        private note with its own files.
      </P>

      <H2 id="site-style">Site style</H2>
      <GuideList>
        <li>Open <InlineLink href="/settings/publishing">Settings → Publishing</InlineLink>.</li>
        <li>Under Site template, choose a theme, site title, accent color, font, and default color scheme.</li>
        <li>Set whether published pages show the "Published with Filestor" footer.</li>
        <li>There is no Save button: each change saves as you make it, and the site title when you leave its field.</li>
      </GuideList>

      <H2 id="urls">URLs</H2>
      <GuideList>
        <li>
          Your first publish creates a handle for pretty Filestor URLs from your name. Change it under{" "}
          <UiPath>Handle</UiPath> in Settings → Publishing with <UiPath>Save handle</UiPath>.
        </li>
        <li>Configure a verified custom domain when you want your own hostname.</li>
        <li>Use <InlineLink href="/docs/custom-domains">Custom domains</InlineLink> for the DNS setup path.</li>
      </GuideList>

      <H2 id="unpublish">Unpublish</H2>
      <P>
        Choose Unpublish for one page in the Publish to web tab or in Published pages
        in Settings → Publishing. Expiry or unpublishing stops new requests to both
        URLs and the attachment endpoint for that page. Other pages and share links can
        remain live. Copies already downloaded can persist, and temporary storage URLs
        can work until they expire. The original note stays in place.
      </P>
      <P>
        Publishing again creates a new secret link. The previous secret stays invalid.
        Reusing a title under the same handle or custom domain can bring back the old
        public address. Anyone with that bookmark may see the new page.
      </P>
    </DocsArticle>
  );
}
