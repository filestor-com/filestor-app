import { DocsArticle, GuideList, H2, P } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Preview, search, and versions - Filestor Docs",
};

export default function SearchGuide() {
  return (
    <DocsArticle
      title="Preview, search, and versions"
      description="Preview common file types, find indexed content, and restore older object versions when the storage provider supports it."
    >
      <H2 id="previews">Previews</H2>
      <P>
        Filestor previews common file types in the browser, including text, Markdown, images, PDFs,
        video, and Office files when conversion support is available.
      </P>

      <P>
        If the preview panel says <strong>No preview available</strong>, the file can still be
        downloaded. Right-click the file and choose <strong>Download</strong>. For unsupported
        files such as .bin, <strong>Open</strong> also requests a download. The folder stays open.
        Select another file to switch previews, or use <strong>Close preview</strong> on a phone.
      </P>

      <H2 id="search">Search</H2>
      <GuideList>
        <li>Use search to find indexed file names and text content across connected roots.</li>
        <li>
          Use Search at the top of the main pane, press Ctrl+K (⌘K on a Mac), or press / in the
          sidebar to search the whole workspace from any page.
        </li>
        <li>
          Choose Search this folder in the Explorer toolbar to limit results to the current folder.
          Choose Search everywhere or press Backspace in the empty box to return to workspace search.
        </li>
        <li>
          Workspace search also finds active boards by name or key and matching issues across the boards
          you can read. It shows up to five recent issues per board. Choose All matches to see the rest.
        </li>
        <li>
          Results appear in Notes, Files, Boards and Issues groups above Actions. Click a result or
          use the arrow keys and Enter. A note opens in Notes, a file is selected in its Explorer folder,
          and a board or issue opens on its own page.
        </li>
        <li>
          Editors can also create a note named after what they typed, or, opened from a folder or
          vault, upload files to it.
        </li>
        <li>
          Type the name of a Settings section, such as Billing or Audit log, to go straight to it. Only
          the sections you can use are offered.
        </li>
        <li>
          File names and paths update in the background after uploads, renames, moves and deletions.
          An open list can still show an old snippet. Selecting a note checks that the file is
          still there and readable. If the check fails, Search stays open. Try again after
          reconnecting or repeat your search to refresh the results. Refresh Explorer to check the
          current folder. After a move, try Search everywhere with the current file name.
        </li>
        <li>
          For a new or edited text file, search by name first. The old text may disappear before
          the new text is searchable. Refreshing the folder does not rebuild the index. Ask an
          owner or admin to reindex the storage root and wait for completion, then search again.
          Reindexing also restores text matches after a move or rename.
        </li>
        <li>
          On R2 and S3, Filestor indexes up to the first 100 KiB of supported text files, including
          .txt and .md. Files such as .bin are searchable by name only, even after reindexing.
        </li>
        <li>
          An open search can still show earlier matches and snippets. If access changes, close
          Search and run the query again. Fresh searches check current permissions without
          waiting for a reindex.
        </li>
      </GuideList>

      <H2 id="versions">Versions</H2>
      <GuideList>
        <li>
          Open version history from a selected file when native versioning is available: choose
          Version history in its context menu, or in the Versions section of the preview panel on
          S3 volumes.
        </li>
        <li>Restore an older version to make it the current file.</li>
        <li>
          Restore a deleted file: deleted files aren&apos;t listed, so right-click an empty part of the
          folder it was in and choose Restore a deleted file…, then enter its exact name. Its version
          history opens; choose Undelete to bring back the version from before it was deleted. This is
          offered to editors and above on S3 volumes.
        </li>
        <li>Cloudflare R2 and agent-backed roots have no version history; they report versioning unavailable.</li>
      </GuideList>
    </DocsArticle>
  );
}
