import { Code, DocsArticle, GuideList, H2, H3, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Boards and issues - Filestor Docs",
};

export default function BoardGuide() {
  return (
    <DocsArticle
      title="Boards and issues"
      description="Track work as issues on a board: create boards, file and move issues, filter the list, discuss work, and archive or delete boards."
    >
      <P>
        Board tracks work as issues that move through a board&apos;s states, its columns. Every board
        starts with <UiPath>Backlog</UiPath>, <UiPath>Todo</UiPath>, <UiPath>In progress</UiPath>,{" "}
        <UiPath>Done</UiPath> and <UiPath>Canceled</UiPath>; owners and admins can add, rename, reorder
        and remove columns in <UiPath>Board settings</UiPath> → <UiPath>Columns</UiPath>. Boards are under <UiPath>Boards</UiPath> in the sidebar. For a
        step-by-step walkthrough, see{" "}
        <InlineLink href="/docs/cookbook/app/run-a-project-on-a-board">Run a project on a board</InlineLink>;
        for pull requests, see{" "}
        <InlineLink href="/docs/board/github">GitHub on boards</InlineLink>; to have a coding agent such
        as Claude Code or Codex work the issues, see{" "}
        <InlineLink href="/docs/board/agents">Coding agents on boards</InlineLink>.
      </P>

      <P>
        The <InlineLink href="/docs/issues">Issues</InlineLink> area tracks tickets and sub-issues
        in a separate database. You can{" "}
        <InlineLink href="/docs/issues/board">link a board issue to the tickets it addresses</InlineLink>.
      </P>

      <H2 id="roles">Who can do what</H2>
      <GuideList>
        <li>
          <strong>Owners and admins</strong> create boards, open <UiPath>Board settings</UiPath> (with the
          board&apos;s linked GitHub repositories), and do everything editors do.
        </li>
        <li>
          <strong>Editors</strong> create, edit, move, assign, comment on and archive issues on any
          board they can read.
        </li>
        <li>
          <strong>Viewers</strong> read boards shared with them. Issue fields show read-only, with no
          create, move or comment controls.
        </li>
        <li>Nobody can change issues on an archived board.</li>
      </GuideList>

      <H2 id="find">Find boards</H2>
      <P>
        Open <InlineLink href="/board">Boards</InlineLink> to list the boards you can read. Each row shows
        the board&apos;s name and key, with a <UiPath>Restricted</UiPath> badge if only some members can
        read it. Switch between <UiPath>Active</UiPath> and <UiPath>Archived</UiPath> to see archived
        boards. Your boards are also listed under <UiPath>Boards</UiPath> in the sidebar.
      </P>

      <H2 id="create">Create a board</H2>
      <P>
        Owners and admins can select an R2 storage under <UiPath>Boards</UiPath> in the sidebar
        and choose <UiPath>New → Create board</UiPath>. Use <UiPath>Up</UiPath> to return to all boards.
        To connect another storage, use the{" "}
        <UiPath>+</UiPath> beside <UiPath>Boards</UiPath>.
      </P>
      <GuideList>
        <li>Give the board a <UiPath>Name</UiPath> of 1–120 characters after trimming spaces.</li>
        <li>
          <UiPath>Key</UiPath>: starts every issue key, so a board keyed <Code>OPS</Code> numbers its
          issues <Code>OPS-1</Code>, <Code>OPS-2</Code> and so on. It&apos;s 2–10 uppercase letters or
          digits, starting with a letter, unique in the workspace. Filestor suggests one from the name.{" "}
          <strong>It can&apos;t be changed later.</strong> The form capitalizes letters, drops punctuation
          and keeps the first ten letters and digits. Check the result before saving.
          Archived boards keep their keys so their issues keep the same identifiers on restore.
          If <Code>OPS</Code> is taken, try an unused key such as <Code>OPS2</Code>.
        </li>
        <li>
          <UiPath>Who can read it</UiPath>: <UiPath>Everyone in the workspace</UiPath>, or{" "}
          <UiPath>Editors, managers and the groups you choose</UiPath>, ticking groups under{" "}
          <UiPath>Groups that can read this board</UiPath>. This can&apos;t be changed later either.
        </li>
        <li>
          <UiPath>Where its data is stored</UiPath>: an R2 storage root. Issues, comments and images are
          kept in your bucket under <Code>.filestor/boards/</Code>, and the root can&apos;t be removed
          while a board uses it. If the workspace has no R2 root,{" "}
          <InlineLink href="/docs/storage">connect one</InlineLink> first.
        </li>
      </GuideList>

      <H2 id="board-page">The board page</H2>
      <P>
        The header shows the board&apos;s key, its issue count (in the list) and any{" "}
        <UiPath>Restricted</UiPath> or <UiPath>Archived</UiPath> badge. Editors see{" "}
        <UiPath>Create issue</UiPath>; owners and admins also see <UiPath>Board settings</UiPath>.
      </P>
      <H3>Layout</H3>
      <P>
        <UiPath>List</UiPath> shows a table of issues with their key, title, status, priority, assignee
        and due date. <UiPath>Board</UiPath> shows one column per state, with a count in each header.
        On a phone, one column shows at a time: pick it with <UiPath>Column</UiPath>. The layout and
        every filter are kept in the page&apos;s address, so you can bookmark or share a view.
      </P>
      <H3>Search, filters and sort</H3>
      <P>
        Search matches an issue key, part of a title, or whole words in titles and descriptions.{" "}
        <UiPath>Filters</UiPath> narrows the issues by:
      </P>
      <GuideList>
        <li><UiPath>Status</UiPath>, <UiPath>Assignee</UiPath> (<UiPath>Me</UiPath>, <UiPath>Unassigned</UiPath> or a member) and <UiPath>Priority</UiPath>;</li>
        <li><UiPath>Last worked via</UiPath>: <UiPath>Browser</UiPath>, or <UiPath>API &amp; agents</UiPath> for work done with an API token;</li>
        <li><UiPath>Closed</UiPath>: issues closed in the last 7, 30 or 90 days;</li>
        <li><UiPath>Pull requests</UiPath>: by the state of their linked pull requests;</li>
        <li><UiPath>Needs input</UiPath>: issues with an open question;</li>
        <li><UiPath>Show archived</UiPath>: include archived issues.</li>
      </GuideList>
      <P>
        An issue must match all selected filter groups. If nothing matches, remove a chip
        or choose <UiPath>Clear all</UiPath> to broaden the results.
        Each active filter shows as a chip you can remove, with <UiPath>Clear all</UiPath>. On the board
        layout, a status filter that hides columns shows a banner with <UiPath>Show all states</UiPath>.{" "}
        <UiPath>Sort</UiPath> is <UiPath>Board order</UiPath> (the order you arrange) or{" "}
        <UiPath>Recently updated</UiPath>.
      </P>
      <P>
        A board opens on its <InlineLink href="#default-view">default view</InlineLink>. Changing a
        filter or the sort puts the whole view in the address, so a shared link shows what you see;{" "}
        <UiPath>Reset to default</UiPath> goes back to the board&apos;s default, and <UiPath>Clear all</UiPath>{" "}
        shows every issue.
      </P>
      <H3>Counts and activity</H3>
      <P>
        Above the issues, counts show <UiPath>Needs input</UiPath>,{" "}
        <UiPath>In progress · last via API &amp; agents</UiPath> and, on a board linked to GitHub,{" "}
        <UiPath>With open PRs</UiPath> and <UiPath>Failing checks</UiPath>. Choose a count to filter
        the issues to it. <UiPath>Activity</UiPath> lists the board&apos;s recent changes, newest first,
        each marked <UiPath>browser</UiPath>, <UiPath>sync</UiPath> (a GitHub change) or{" "}
        <UiPath>via</UiPath> and the tool&apos;s name for API work. It sits beside the issues on wide
        screens; elsewhere, choose <UiPath>Activity</UiPath> in the toolbar.
      </P>

      <H2 id="issues">Work with issues</H2>
      <H3>Create</H3>
      <P>
        Choose <UiPath>Create issue</UiPath> in the header, or <UiPath>Add issue</UiPath> at the top of a
        column. Enter a <UiPath>Title</UiPath> and, optionally, a description, status and priority (
        <UiPath>None</UiPath>, <UiPath>Urgent</UiPath>, <UiPath>High</UiPath>, <UiPath>Medium</UiPath>{" "}
        or <UiPath>Low</UiPath>). Set the assignee and due date on the issue&apos;s page.
      </P>
      <P>
        Write a single-line title of 1–240 characters, such as <Code>Book a room</Code>. Leading
        and trailing spaces are trimmed. A title made only of spaces keeps Create issue disabled.
      </P>
      <H3>Move</H3>
      <GuideList>
        <li>Drag a card to another column, or between cards when the sort is <UiPath>Board order</UiPath>.</li>
        <li>
          From the keyboard, open the card&apos;s <UiPath>⋯</UiPath> menu: <UiPath>Move up</UiPath>,{" "}
          <UiPath>Move down</UiPath>, or <UiPath>Move to</UiPath> another state.
        </li>
        <li>On the issue&apos;s page, change <UiPath>Status</UiPath>.</li>
      </GuideList>
      <P>
        If someone else changed the issue first, the move is refused and the board shows why.
      </P>
      <H3>Edit</H3>
      <P>
        Choose an issue&apos;s key or title to open its page. <UiPath>Status</UiPath>,{" "}
        <UiPath>Priority</UiPath>, <UiPath>Assignee</UiPath> and <UiPath>Due date</UiPath> save as soon
        as you change them. Only editors, admins and owners can be assigned. To change the title or
        description, choose <UiPath>Edit</UiPath>, then <UiPath>Save</UiPath>; <Code>Esc</Code>{" "}
        cancels. If someone else saved first, choose <UiPath>Keep editing my draft</UiPath> or{" "}
        <UiPath>Use current version</UiPath>. The issue&apos;s <UiPath>Activity</UiPath> lists every
        change to it.
      </P>
      <H3>Archive</H3>
      <P>
        <UiPath>Archive</UiPath> on the issue&apos;s page makes the issue read-only and hides it from
        the board unless <UiPath>Show archived</UiPath> is on. <UiPath>Restore</UiPath> brings it back.
        Issues can&apos;t be deleted.
      </P>

      <H2 id="comments">Comments, questions and images</H2>
      <GuideList>
        <li>Write under <UiPath>Comments</UiPath> on the issue&apos;s page and choose <UiPath>Post comment</UiPath>.</li>
        <li>
          Tick <UiPath>Ask as a question</UiPath> to ask something that blocks the work. The issue
          shows <UiPath>Needs input</UiPath> until someone other than the asker replies, or an editor
          chooses <UiPath>Mark answered</UiPath>. Questions don&apos;t send notifications.
        </li>
        <li>
          Choose <UiPath>Add image</UiPath> or paste an image in a comment or the description. PNG,
          JPEG and WebP images up to 10 MiB are accepted; Filestor removes their location and other
          metadata. For a file without an extension, Filestor adds one to the upload when your
          browser identifies the format. If it cannot identify the image, give the local file
          the correct extension and select it again.
        </li>
        <li>
          You can edit or remove your own comments. Admins and owners can redact anyone&apos;s.
        </li>
      </GuideList>

      <P>
        Comments need text and can contain up to 16,384 UTF-8 bytes. Accented letters and emoji
        can take several bytes each. Shorten a rejected draft and post it again.
        If a transfer loses its connection, wait for the automatic checks, then choose{" "}
        <UiPath>Check again</UiPath> if offered. Use <UiPath>Retry</UiPath> for a failed upload.
        Keep the file extension, especially <Code>.webp</Code>, so the format can be recognized.
      </P>

      <H2 id="columns">Columns</H2>
      <P>
        Each column is a status, and each status is in one of five categories: Backlog, Todo, In
        progress, Done or Canceled. Pull requests, coding agents, the API and the{" "}
        <UiPath>Closed</UiPath> filter go by the category, so they work whatever the columns are called. Owners and
        admins edit columns in <UiPath>Board settings</UiPath> → <UiPath>Columns</UiPath>. Changes are a
        draft until <UiPath>Save columns</UiPath>; <UiPath>Cancel</UiPath> discards them.
      </P>
      <GuideList>
        <li>
          <strong>Add</strong>: type a <UiPath>New column</UiPath> name, pick its{" "}
          <UiPath>Category</UiPath> and choose <UiPath>Add column</UiPath>. It goes after the last
          column of its category.
        </li>
        <li>
          <strong>Rename</strong> any column. Its category can&apos;t change: add a column in the other
          category and remove the old one.
        </li>
        <li><strong>Reorder</strong> with <UiPath>Move up</UiPath> and <UiPath>Move down</UiPath>. Columns can be in any order.</li>
        <li>
          <strong>Remove</strong>: a column holding issues asks where they go. They move to that column,
          archived ones too, keeping their order and taking its category, and each move shows in the
          issue&apos;s activity. Every category keeps at least one column, so the last column of a
          category can&apos;t be removed.
        </li>
      </GuideList>
      <P>
        A board has at most 20 columns. To free a slot, remove a spare column and save.
        Use a single line of 1–32 characters after trimming. Names must be unique across all
        categories, ignoring case. If someone
        else changed the columns first, the save is refused and the current columns load.
      </P>

      <H2 id="default-view">Default view</H2>
      <P>
        A board opens on its default view when its link names no filters. Owners and admins set it in{" "}
        <UiPath>Board settings</UiPath> → <UiPath>Default view</UiPath>: a <UiPath>Sort</UiPath> (
        <UiPath>Board order</UiPath> or <UiPath>Recently updated</UiPath>) and any of the toolbar&apos;s
        filters, then <UiPath>Save default view</UiPath>. <UiPath>Use current view</UiPath> copies what
        the board shows now. Search is never part of it.
      </P>
      <GuideList>
        <li>
          <UiPath>Closed</UiPath> keeps rolling: the last 7, 30 or 90 days, counted from the day you open
          the board. A Closed date that isn&apos;t one of those windows isn&apos;t copied.
        </li>
        <li>A column removed later drops out of the default view.</li>
        <li>
          <UiPath>Reset to default</UiPath> shows while the board shows something else, and goes back to
          the default, keeping your search and layout. <UiPath>Clear all</UiPath> shows every issue.
        </li>
      </GuideList>

      <H2 id="copy-from-notes">Copy a Kanban note into a board</H2>
      <P>
        A Kanban note&apos;s header has <UiPath>Copy into Board</UiPath> for note editors. Choose the
        destination board, map each note column to a category (its issues go to that category&apos;s
        first column), review the titles and what won&apos;t be
        copied, then choose <UiPath>Copy 12 issues</UiPath> (the number you&apos;re copying). It&apos;s a one-time copy: the note is unchanged,
        and later edits to it don&apos;t sync. A note of up to 1 MiB and 200 cards can be copied.
      </P>

      <H2 id="archive-delete">Archive, restore and delete a board</H2>
      <P>
        Owners and admins open <UiPath>Board settings</UiPath>. <UiPath>Archive board</UiPath> keeps
        its issues readable and stops changes. On an archived board, <UiPath>Restore board</UiPath>{" "}
        turns it back on, and <UiPath>Delete board</UiPath>, after you type the board&apos;s key,
        removes its issues, comments, images and linked repositories for good.
      </P>

      <H2 id="limits">Limits</H2>
      <GuideList>
        <li>100 boards per workspace, including archived boards.</li>
        <li>10,000 issues per board, including archived issues. If a board fills up, create new issues on another board with space.</li>
        <li>1,000 comments per issue.</li>
        <li>Images: PNG, JPEG or WebP, up to 10 MiB each.</li>
      </GuideList>
    </DocsArticle>
  );
}
