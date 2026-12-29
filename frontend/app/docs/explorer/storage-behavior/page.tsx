import { Code, DocsArticle, GuideList, H2, H3, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "File names, transfers and recovery - Filestor Docs",
};

export default function ExplorerStorageGuide() {
  return (
    <DocsArticle
      title="File names, transfers and recovery"
      description="Check what happens to an existing file before you copy, move, rename or delete it."
    >
      <P>
        Editors, admins and owners can change files when the workspace allows writes.
        Viewers can inspect accessible files and their history. They can&apos;t change or restore them.
        Before changing important data, keep an independent copy and check that you can open it.
      </P>

      <H2 id="names">When names look alike</H2>
      <P>
        R2 and S3 distinguish uppercase and lowercase letters. With <Code>sentinel.txt</Code> in
        the folder, <UiPath>New text file</UiPath> can create a separate, empty{" "}
        <Code>SENTINEL.txt</Code>. Uploading <Code>Sentinel.txt</Code> creates a third file.
        Folders named <Code>Project</Code> and <Code>PROJECT</Code> have separate contents.
      </P>
      <P>
        Even two names displayed as <Code>café</Code> can differ. One may use a single accented
        letter, the other an e followed by a separate accent. On Cloudflare R2 these spellings
        can refer to the same file or folder. Explorer refuses a second creation or rename
        to the occupied name. Refresh to see the first spelling and reopen it to check the contents.
        On S3 the two spellings can be separate keys. Copy the exact name from the listing.
      </P>
      <P>
        Before moving files to R2, give similar names a visible difference, such as{" "}
        <Code>café-east</Code> and <Code>café-west</Code>. If an external tool has already used both
        spellings for one folder, listings can overlap. Stop edits and verify the object names
        and backups before moving or deleting either folder.
      </P>
      <P>
        An agent follows its local filesystem. Some drives treat two spellings as the same name.
        For files you plan to transfer, choose names that differ visibly, such as{" "}
        <Code>project-east</Code> and <Code>project-west</Code>. Compare the file contents before
        removing a duplicate.
      </P>
      <P>
        To change capitalization on R2 or S3, use <UiPath>Rename</UiPath> with a free name.
        If the new spelling already exists, choose another name. On an agent, rename can
        replace a file. Back up both files, check the destination and use a unique temporary
        name between the old and new spellings. Cancel if you can&apos;t verify the target.
      </P>

      <H2 id="transfers">Copy, move and upload</H2>
      <GuideList>
        <li>
          Within one R2 or S3 volume, <UiPath>Copy to</UiPath> leaves the source in place.
          When the name is taken, Explorer tries numbered names in order. If{" "}
          <Code>report.md</Code>, <Code>report (1).md</Code> and <Code>report (3).md</Code>{" "}
          exist, the copy becomes <Code>report (2).md</Code>. An existing folder gets a
          separate sibling such as <Code>Project (1)</Code>. Check inside it for the copied tree.
        </li>
        <li>
          On those volumes, <UiPath>Move to</UiPath> and <UiPath>Rename</UiPath> refuse an
          occupied name. A difference in capitalization alone allows a separate file or folder.
          A successful move removes the original from its old location.
        </li>
        <li>
          An upload skips an occupied filename. If two uploads compete for the same free name,
          one can succeed and the other reports a conflict. Check the saved bytes and rename
          the local copy before trying again. A refused upload adds no recoverable revision.
        </li>
        <li>
          Cancel before confirming to leave the originals untouched. Closing a dialog after
          submitting a change can&apos;t undo work already sent. An interrupted folder move can
          leave some children at the destination. Copy and Rename can also stop partway if
          another writer creates a competing item. Check both trees, including empty folders.
          Keep both copies until you have verified every file. Retry into an unused folder.
        </li>
      </GuideList>
      <P>
        Pause edits during a folder transfer. Explorer checks the source again before removing
        each copied batch, but another writer can still change a file after the check. If cleanup
        fails, some originals may already be gone. Refresh both folders and compare the contents
        before deleting anything or retrying. A failed folder deletion can also leave some items behind.
      </P>
      <P>
        Explorer can&apos;t copy or move between separate volumes, even with a free name.
        Agent volumes don&apos;t support these actions within a volume either. Download the
        source files, recreate the folder structure, then upload the files to the new location.
        Reopen them there and compare the contents before deleting any originals. Version
        history doesn&apos;t travel with a download.
      </P>

      <H2 id="recovery">After deletion or replacement</H2>
      <P>
        Cancel in the Delete dialog to keep the folder and everything inside. After a confirmed
        deletion, recovery depends on the storage provider and the revisions it retained.
      </P>
      <H3>R2 and local agent files</H3>
      <P>
        Neither offers version recovery in Filestor. Copy a verified R2 backup into the
        original folder or upload a saved local copy. An agent removes files and nested
        folders directly from disk. Check for a separate filesystem snapshot or backup,
        recreate any missing folders and compare the restored contents.
      </P>
      <H3>S3 with versioning enabled</H3>
      <P>
        For a deleted file, right-click empty space in its original folder, choose{" "}
        <UiPath>Restore a deleted file…</UiPath>, enter the exact name and select{" "}
        <UiPath>Find</UiPath>. If no versions appear, check the folder and spelling,
        including capitalization. <UiPath>Undelete</UiPath> removes the current deletion
        marker, exposing the preceding revision if it still exists.
      </P>
      <P>
        For an existing file, open <UiPath>Version history</UiPath> and select{" "}
        <UiPath>Restore</UiPath> beside the revision you want. With versioning enabled,
        this creates a new current revision. The replaced contents stay in history while
        the bucket retains them.
      </P>
      <H3>S3 without active versioning</H3>
      <P>
        The S3 lookup can be available even if no versions were saved. A file deleted
        from a never-versioned bucket needs an independent backup. In a suspended bucket,
        older numbered revisions can survive. Deleting the file can permanently remove
        data written during suspension. Undelete may reveal a much older revision.
        Check the dates and contents before you rely on it.
      </P>
      <P>
        Return to the <InlineLink href="/docs/explorer#rename-move">Explorer guide</InlineLink>{" "}
        or see <InlineLink href="/docs/search#versions">Versions</InlineLink>.
      </P>
    </DocsArticle>
  );
}
