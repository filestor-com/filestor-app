import { Code, DocsArticle, GuideList, H2, H3, InlineLink, P, Pre, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Notes guide - Filestor Docs",
};

export default function NotesGuide() {
  return (
    <DocsArticle
      title="Notes guide"
      description="Use Notes as a Markdown workspace for writing, backlinks, diagrams, boards, calendars, journals, and graph navigation."
    >
      <H2 id="vault">Markdown vault</H2>
      <P>
        Open <InlineLink href="/notes">Notes</InlineLink> to browse Markdown files as a vault. Notes
        supports Markdown editing, wikilinks, tags, backlinks, and graph navigation. Your vaults are
        in the sidebar&apos;s <UiPath>Notes</UiPath> section: use <UiPath>Add vault…</UiPath>, or{" "}
        <UiPath>Open as vault</UiPath> on a volume under <UiPath>Files</UiPath>, to open any storage
        volume as a vault.
      </P>
      <GuideList>
        <li>
          Choose a vault or folder name to open it on the right. The chevron expands or collapses
          the sidebar tree. Use the breadcrumbs above a folder to return to its parents.
        </li>
        <li>
          <UiPath>All</UiPath> shows the current folder’s subfolders and notes. <UiPath>Notes</UiPath>{" "}
          lists all notes in that folder and its subfolders together. Select a note to open it.
        </li>
        <li>Use source view for raw Markdown editing.</li>
        <li>Use split view when you want editing and preview side by side.</li>
        <li>
          Use reading view when you want the rendered page. Checklists show as checkboxes, and a
          quote that starts with <Code>[!note]</Code>, <Code>[!tip]</Code>,{" "}
          <Code>[!warning]</Code> or <Code>[!caution]</Code> (optionally followed by a title)
          shows as a callout.
        </li>
        <li>
          The note&apos;s header shows where it lives (its vault and folders) and whether your
          changes are <UiPath>Saving…</UiPath> or <UiPath>Saved</UiPath>, or why they were not
          saved. Under the title, click a tag to show the vault&apos;s notes with that tag; the row
          also shows when the note was last edited and whether you have published it.
          See <InlineLink href="#save-recovery">how to recover unsaved changes</InlineLink> before
          reloading an editor that shows a save error.
        </li>
        <li>
          <UiPath>More actions</UiPath> in the header copies a link to the note (a wikilink you
          can paste into another note) and, if you can edit it, renames or deletes it. The header
          also has <UiPath>Share</UiPath> and <UiPath>Publish</UiPath>, and, in source or split
          view, <UiPath>Attach</UiPath> for adding a file from Explorer.
        </li>
        <li>
          Notes save as you type; <Code>Ctrl+S</Code> (<Code>⌘S</Code> on a Mac) saves at once, and{" "}
          <Code>Ctrl+Shift+A</Code> opens Attach.
        </li>
        <li>
          The side panel beside a note has three tabs: <UiPath>Outline</UiPath> lists the
          note&apos;s headings (choose one to jump to it), <UiPath>Backlinks</UiPath> lists the
          notes that link here, and <UiPath>Scratch pad</UiPath> keeps quick notes for the vault.
          Use the arrow keys to move between the tabs, and the <UiPath>Side panel</UiPath> button
          in the note&apos;s header to show or hide it.
        </li>
        <li>
          Every note and vault view has its own address, so you can bookmark or share it, reload
          it, and move between notes with your browser&apos;s Back and Forward.
        </li>
        <li>
          Right-click a note, folder or the editor for its menu, or press <Code>Shift+F10</Code> from
          the keyboard.
        </li>
        <li>
          A note deleted elsewhere, or whose access was removed, closes when you return to the
          window; one with unsaved changes stays open read-only so you can copy them.
        </li>
      </GuideList>

      <H2 id="new-note">Name a new note</H2>
      <P>
        If you can edit the vault, choose <UiPath>New note</UiPath>. Enter a name such as
        <Code>Plan</Code> to create <Code>Plan.md</Code>. A blank name creates nothing.
        The preview shows where the note will go. From the vault root, <Code>a/b</Code>
        creates <Code>a/b.md</Code>. Use <Code>/</Code> for more levels. Notes trims each
        part and skips empty parts, so <Code>a//b</Code> has the same destination.
      </P>
      <P>
        On R2, two folder names can look identical even when their accents are typed differently.
        If Notes reports a different folder spelling, open the original folder from the sidebar
        and create the note there. To keep the notes separate, choose a visibly different folder name.
      </P>
      <GuideList>
        <li>
          Existing Markdown extensions keep their spelling. <Code>Plan.md</Code> and
          <Code>Plan.MARKDOWN</Code> keep their names. <Code>Plan.txt</Code> becomes
          <Code>Plan.txt.md</Code>. If the file exists, open it or choose another name.
        </li>
        <li>
          Missing folders are created in order. If a step fails, check for folders already
          created, correct the path or access problem, and try again. Existing folders can be reused.
        </li>
        <li>
          R2 and S3 distinguish <Code>Plan.md</Code> from <Code>plan.md</Code>. On R2,
          typing the accent in <Code>Café.md</Code> separately can still match the existing note.
          If New note or Rename reports a conflict, reload and open the original to check its text.
          Choose a visibly different name such as <Code>Café-2.md</Code> for a second note.
          S3 can keep both spellings. An agent follows its local filesystem.
        </li>
      </GuideList>

      <H2 id="rename-move">Rename or move a note or folder</H2>
      <P>
        In the Notes sidebar, right-click a note or folder and choose <UiPath>Rename…</UiPath>.
        On R2 or S3 you can also choose <UiPath>Move note to…</UiPath> or{" "}
        <UiPath>Move folder to…</UiPath>, or drag the item into another folder.
      </P>
      <GuideList>
        <li>
          On current servers, R2 and S3 refuse an occupied destination. For example, if both{" "}
          <Code>Plan.md</Code> and <Code>plan.md</Code> exist, renaming <Code>Plan.md</Code> to{" "}
          <Code>plan</Code> leaves both files intact. Choose a free name or another folder.
          Two spellings of an accented letter can look alike. Check the full path and contents
          before editing. Older servers may replace existing items. Upgrade the server first.
        </li>
        <li>
          If the listing shows a possible conflict or is incomplete, <UiPath>Move if available</UiPath>{" "}
          asks the server to move only to a free destination. If a folder transfer stops partway,
          check both locations for copied files before retrying. Keep both copies until you
          have verified the contents.
        </li>
        <li>
          Agent vaults don&apos;t support Move. On an agent, Rename can replace an existing
          item. Cancel unless you have checked the destination and backed up what you need.
          For unsaved changes, see <InlineLink href="/docs/notes#save-recovery">Recover unsaved changes</InlineLink>.
        </li>
      </GuideList>

      <H2 id="mermaid">Mermaid diagrams</H2>
      <P>
        Mermaid diagrams are stored directly inside Markdown notes and render in preview, split
        view, reading view, and published pages.
      </P>
      <GuideList>
        <li>Create or open a Markdown note.</li>
        <li>Switch to source or split view and insert a fenced <Code>mermaid</Code> block.</li>
        <li>Switch back to split or reading view to check the rendered diagram.</li>
      </GuideList>
      <Pre>{`# Project flow

\`\`\`mermaid
graph TD
  Idea --> Draft
  Draft --> Review
  Review --> Publish
\`\`\``}</Pre>

      <H2 id="save-recovery">Recover unsaved changes</H2>
      <P>
        Open a saved Markdown note with write access. In split view, the preview follows what you
        type immediately. Wait for <UiPath>Saved</UiPath> before reloading. If the header says{" "}
        <UiPath>Not saved</UiPath>, keep the tab open and copy your draft somewhere safe.
        Reloading can discard it.
      </P>
      <GuideList>
        <li>
          <strong>Failed save or lost connection.</strong> A rejected save can show the storage
          error. If you go offline, you may see only <UiPath>Save failed</UiPath>. The preview
          can show your draft while the file still holds the earlier text. After the
          problem clears, check for other edits before retrying. Reconnecting alone may leave
          your draft unsaved. Press <Code>Ctrl+S</Code> or <Code>⌘S</Code> in the editor, wait
          for <UiPath>Saved</UiPath>, then reload to check the note and its preview.
        </li>
        <li>
          <strong>Write access removed.</strong> If you change from editor to viewer but can
          still read the note, the server rejects further saves. Once the role refreshes, look
          for <UiPath>Read-only — unsaved changes</UiPath> and choose{" "}
          <UiPath>Copy unsaved text</UiPath>. Paste into an approved location where you can
          write, or ask an authorized editor to save a separate copy. The original stayed
          unchanged on both R2 and S3.
        </li>
        <li>
          <strong>Two writers.</strong> When two sessions start from the same revision, the
          last successful save can replace the first without a warning or merge. Both sessions
          show the last edit after a reload. Copy any earlier text still visible in another tab
          before refreshing, then reconcile the copies. On S3 with versioning already enabled,
          you can also recover either saved edit. Keep a copy of the current text, close the
          editors, then choose <UiPath>Version history</UiPath> on the file in Explorer and{" "}
          <UiPath>Restore</UiPath> the version you need. This makes it the current version.
        </li>
      </GuideList>

      <H2 id="note-links">Repair wikilinks and backlinks</H2>
      <P>
        In a vault with one <Code>Target.md</Code>, <Code>[[Target]]</Code> opens that note.
        Choose <UiPath>Backlinks</UiPath> in its <UiPath>Side panel</UiPath> to see the referring
        note. After renaming the file to <Code>Renamed.md</Code>, the source still says{" "}
        <Code>[[Target]]</Code>. The old link has a dashed underline in preview and the renamed
        note loses that backlink. Edit the source to <Code>[[Renamed]]</Code>, let it save,
        then follow the link and check the backlinks again after the vault index refreshes.
      </P>
      <P>
        Deleting a target also leaves the source link in place. Notes it linked to lose the
        deleted note from their backlinks. If you can edit, following a missing link can create
        a new empty note. Recreating the original path restores incoming links. Recover the
        original body separately to bring back its outgoing links.
      </P>

      <H2 id="note-attachments">Keep or reuse attachments</H2>
      <P>
        Pasting an image file into a writable note saves it in the{" "}
        <Code>attachments</Code> folder beside the note. For example,{" "}
        <Code>![map.png](attachments/map.png)</Code> still loads after a rename in the same
        folder. If preview shows a broken image, find the file in Explorer and correct the
        path in the Markdown relative to the note’s folder. You can reuse the existing image
        without uploading it again.
      </P>
      <P>
        Deleting a note leaves its files in place. Images used by another note still load for
        readers with access. An image used only by the deleted note stays available to link
        again. Check for other references before removing unused files separately in Explorer.
      </P>
      <P>
        We checked saves, links and images in Chromium as a workspace owner using simulated R2
        storage. We also checked the editor-to-viewer change on simulated R2 and S3, and
        recovered both writers’ edits as an owner on versioned S3.
      </P>

      <H2 id="boards">Kanban notes</H2>
      <P>
        Kanban notes are Markdown-backed boards. Filestor stores them under <UiPath>Boards/</UiPath>
        so they stay portable with the rest of your notes. They are separate from the
        <UiPath>Boards</UiPath> section, which holds issues.
      </P>
      <GuideList>
        <li>Under <UiPath>Notes</UiPath>, select a vault, then right-click its name or press <Code>Shift+F10</Code> with the name focused.</li>
        <li>Choose <UiPath>New Kanban note (Markdown)…</UiPath>, enter a name, and create the note.</li>
        <li>Add columns and cards, then drag cards between columns as work moves forward.</li>
        <li>
          To edit a card, double-click its text, or focus it and press <Code>Enter</Code> or{" "}
          <Code>F2</Code>. You can also right-click the card, or press <Code>Shift+F10</Code>, and
          choose <UiPath>Edit card</UiPath>. Press <Code>Enter</Code> to save or{" "}
          <Code>Escape</Code> to cancel.
        </li>
        <li>
          Choose <UiPath>New drawing…</UiPath> from the same menu for a freehand drawing, stored
          under <UiPath>Drawings/</UiPath>.
        </li>
        <li>
          The board&apos;s header shows where it lives, how many columns and cards it has, and
          whether your changes are <UiPath>Saving…</UiPath> or <UiPath>Saved</UiPath>, or why
          they were not saved. Drawings and event calendars have the same header; a drawing&apos;s
          tools sit under its title.
        </li>
        <li>
          If you can only view a board, drawing or calendar, its header says{" "}
          <UiPath>Read-only</UiPath> and it offers no editing tools. If you lose edit access while
          you have unsaved changes, it stays open read-only with{" "}
          <UiPath>Copy unsaved text</UiPath> (or <UiPath>Download unsaved drawing</UiPath>) so you
          can keep them.
        </li>
        <li>
          To turn a Kanban note into issues, choose <UiPath>Copy into Board</UiPath> in its header.
          Pick a board you can edit, map each column&apos;s unchecked and checked cards to a status,
          review the titles and what won&apos;t be copied, then choose{" "}
          <UiPath>Copy N issues</UiPath>. The note isn&apos;t changed, and later edits to it
          don&apos;t sync.
        </li>
      </GuideList>

      <H2 id="calendars">Calendars</H2>
      <P>
        Event calendars are Markdown-backed pages. Filestor stores them under <UiPath>Calendar/</UiPath>
        and renders dated list items in a month grid.
      </P>
      <GuideList>
        <li>Under <UiPath>Notes</UiPath>, select a vault, then right-click its name or press <Code>Shift+F10</Code> with the name focused.</li>
        <li>Choose <UiPath>New calendar…</UiPath>, enter a name, and create the calendar.</li>
        <li>Add, edit, or delete dated events from the calendar grid.</li>
        <li>
          To edit an event, double-click it, or focus it and press <Code>Enter</Code> or{" "}
          <Code>F2</Code>; right-click it, or press <Code>Shift+F10</Code>, for{" "}
          <UiPath>Edit event</UiPath>. Saving an empty event deletes it.
        </li>
        <li>
          Use <UiPath>Previous month</UiPath>, <UiPath>Today</UiPath> and{" "}
          <UiPath>Next month</UiPath> in the calendar&apos;s header to move between months.
        </li>
      </GuideList>

      <H2 id="journals">Journals</H2>
      <H3>Daily notes</H3>
      <P>
        Use the vault&apos;s <UiPath>Calendar</UiPath> and <UiPath>Journal</UiPath> tabs in the right panel for daily notes and journals. This is
        separate from event calendars created with <UiPath>New calendar…</UiPath>.
      </P>
      <GuideList>
        <li>
          In <UiPath>Calendar</UiPath>, use <UiPath>Previous month</UiPath>,{" "}
          <UiPath>Today</UiPath> and <UiPath>Next month</UiPath> in the header to move between
          months, and choose a day to open its note, or create it if you can edit the vault. Days
          with a note show the start of the note, or a dot.
        </li>
        <li>
          <UiPath>Journal settings</UiPath>, also in the Calendar header, sets the folder daily
          notes live in (shown under the view&apos;s title). Press Enter to save it or Escape to
          close it.
        </li>
        <li>
          In <UiPath>Journal</UiPath>, use <UiPath>Previous day</UiPath>, <UiPath>Next day</UiPath>{" "}
          and <UiPath>Today</UiPath> in the header to move between days; the day&apos;s note opens
          below. If the day has no note yet, editors can create it; anyone else is told they can&apos;t
          create notes in the vault.
        </li>
        <li>
          <UiPath>Graph</UiPath> shows how the vault&apos;s notes link to each other, with the
          number of notes and links in its header. Choose a note to open it.
        </li>
      </GuideList>
    </DocsArticle>
  );
}
