import { DocsArticle, GuideList, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Browse and manage files - Filestor Docs",
};

export default function ExplorerGuide() {
  return (
    <DocsArticle
      title="Browse and manage files"
      description="Use Explorer to switch roots, browse folders, upload files, organize content, and inspect selected items."
    >
      <H2 id="open-explorer">Open Explorer</H2>
      <P>
        Open <InlineLink href="/explorer">Explorer</InlineLink>, or pick a volume or folder under
        Files in the sidebar. Every folder has its own address, so you can bookmark it, share it
        with someone who has access, and use the browser&apos;s Back and Forward.
      </P>
      <GuideList>
        <li>Expand a volume or folder in the sidebar to see its folders; More folders… loads the rest.</li>
        <li>In the sidebar, the arrow keys move and expand, and typing a name&apos;s first letters jumps to it.</li>
        <li>Shift+F10 or the context menu key opens a folder&apos;s or file&apos;s menu, as a right-click does.</li>
        <li>Drag items onto a sidebar folder to move them there.</li>
        <li>
          The folder&apos;s header shows where it is (a breadcrumb from the volume down), with{" "}
          <UiPath>Back</UiPath>, <UiPath>Forward</UiPath> and <UiPath>Up</UiPath>, and under its
          name the storage provider, your access (your role, or <UiPath>View only</UiPath>) and
          how many items it holds.
        </li>
      </GuideList>

      <H2 id="manage-files">Manage files</H2>
      <P>
        See <InlineLink href="/docs/explorer/storage-behavior">File names, transfers and recovery</InlineLink>{" "}
        for copy suffixes, cross-volume limits and what you can recover on each storage type.
      </P>
      <GuideList>
        <li>
          Create folders and text files from <UiPath>New</UiPath> in the toolbar, and add files
          with <UiPath>Upload files</UiPath>, where your role allows writes.
          Select at least one file to enable the Upload button.
        </li>
        <li>
          With write access as an editor, admin or owner, open the destination first.{" "}
          <UiPath>New text file</UiPath>, <UiPath>New folder</UiPath> and <UiPath>Rename</UiPath>{" "}
          each take one name. Neither slash (/) nor backslash (\) creates a path here.
          To make x/y, create x, open it, then create y. Notes has its own path input.
        </li>
        <li>
          Enter at least one non-space character. Spaces inside a name are preserved.
          Avoid control characters and encoded dots, slashes or controls. A single dot (.)
          and two dots (..) are reserved. Filestor also reserves .filestor at the top of
          each volume, regardless of case. Try .config or Project notes.txt.
        </li>
        <li>
          Names can use up to 255 UTF-8 bytes. Accented letters can take multiple bytes.
          On R2 and S3, keep the full object key within 1,024 UTF-8 bytes, including the
          volume prefix, slashes, a folder’s final slash and any child paths. Shorten the
          name or use a shallower folder. Filestor keeps dotfiles and trailing dots
          as entered. An agent’s filesystem may restrict paths further, including device
          names such as CON or punctuation such as ? on Windows. Try Report.txt instead.
        </li>
        <li>
          New text file keeps an existing file intact. New folder refuses an existing
          folder and leaves its children in place. On R2 and S3, a file and a folder
          also conflict if they have the same name. If a name is taken, edit it and press
          Enter or Create again. Invalid input stays in the dialog. Closing while
          Creating… is shown cannot cancel a request already sent. If the result is
          unclear, refresh and check the folder before trying again.
        </li>
        <li>
          If a file with the same name already exists, Explorer skips that upload and keeps the
          existing file unchanged. A folder with that name also blocks the upload.
          This also applies when you drop files from your computer.
          Other files in the batch can still upload. Rename the local file or choose another
          folder, then retry only the skipped files. See{" "}
          <InlineLink href="/docs/explorer/uploads">Upload and recover files</InlineLink>{" "}
          for limits, cancellation and recovery after a lost connection.
        </li>
        <li>
          To recover a file that was previously overwritten, check{" "}
          <InlineLink href="/docs/search#versions">Versions</InlineLink> on S3 for an earlier
          copy. Cloudflare R2 and agent-backed roots have no version history. Use a backup or
          a saved local copy instead.
        </li>
        <li>
          Select items to show the selection bar: <UiPath>Download</UiPath>,{" "}
          <UiPath>Copy</UiPath>, <UiPath>Cut</UiPath>, <UiPath>Move to</UiPath>,{" "}
          <UiPath>Copy to</UiPath>, <UiPath>Delete</UiPath>, <UiPath>Share</UiPath> (one file)
          and <UiPath>Attach to note</UiPath>. Viewers see only Download and Clear, plus Share on
          files they already have links for.
        </li>
        <li>Use the context menu for item-specific actions such as Rename, Access and Details.</li>
        <li>
          Ctrl+A (⌘A on a Mac) selects every item shown and Esc clears the selection. Where you can
          edit, Delete deletes, and Ctrl+C, Ctrl+X and Ctrl+V copy, cut and paste.
        </li>
      </GuideList>

      <H2 id="rename-move">Rename or move without replacing files</H2>
      <P>
        With edit access, select one item and press F2 to rename it. In Table view, F2
        does nothing while the checkbox has focus. With the checkbox selected, press
        Tab to focus the item name, then F2.
      </P>
      <P>
        On R2 and S3, Explorer refuses a rename or move when the destination name is taken.
        Choose a different name or folder. This applies to Move to, cut and paste, and dragging
        items within a volume.
        Copy can use a numbered name instead, such as report (1).txt.
      </P>
      <P>
        When a move or rename succeeds, Explorer clears that item from the selection.
        The new name or location stays unchecked. If only some items move, the selection
        count drops and the remaining items stay checked. Check those rows before the
        next bulk action, or press Esc after closing the dialog to start a new selection.
      </P>
      <P>
        A folder can&apos;t contain itself. When moving Projects, choosing Projects or
        any folder under it, such as Projects/Design/Drafts, disables Move and shows
        “Choose a different destination folder.” Choose a sibling such as Archive
        to move it to Archive/Projects.
      </P>
      <P>
        After a conflict, the source stays in place. A folder move or rename can stop partway
        through copying its contents. Check both folders before retrying. In a batch, earlier
        items may already have moved. Retry in the same Move to dialog to skip those items.
      </P>
      <P>
        Agent volumes don&apos;t support Move. Rename on an agent can replace an existing item.
        Check the destination and keep a backup before acknowledging the warning.
      </P>

      <H2 id="views">Views</H2>
      <GuideList>
        <li>
          Use Table when metadata matters: name, kind, size and modified time, plus a Shared
          column while you have live share links or published pages.
        </li>
        <li>Use Gallery when thumbnails matter; small images show a preview as they scroll into view.</li>
        <li>Use List when you want a compact file list.</li>
        <li>Sort by name, size, modified time or type from <UiPath>Sort</UiPath> in the toolbar, or from the Table&apos;s column headers.</li>
        <li>
          Use <UiPath>Toggle preview</UiPath> to show the preview panel and inspect a selected file
          without leaving Explorer. It offers <UiPath>Open</UiPath> and <UiPath>Share</UiPath>, and
          on S3 volumes a <UiPath>Versions</UiPath> section with Version history.
        </li>
      </GuideList>
    </DocsArticle>
  );
}
