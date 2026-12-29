import { Code, DocsArticle, GuideList, GuideSteps, H2, H3, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Issues and sub-issues - Filestor Docs",
};

export default function IssuesGuide() {
  return (
    <DocsArticle
      title="Issues and sub-issues"
      description="Track a report, break it into smaller tickets, and see which parts are done."
    >
      <P>
        Open <InlineLink href="/issues">Issues</InlineLink> to see the issue databases you can read.
        Each database has its own ticket numbers and workflow. For example, you could file a bug
        called “Search misses new files” and add sub-issues to reproduce it and test the fix.
        You can use Issues on its own or{" "}
        <InlineLink href="/docs/issues/board">link tickets to work on a board</InlineLink>.
      </P>

      <H2 id="roles">Who can do what</H2>
      <GuideList>
        <li>
          <strong>Owners and admins</strong> create databases, manage viewer access and workflow
          states, pair boards, and do everything editors do.
        </li>
        <li>
          <strong>Editors</strong> can read all databases and create, edit, assign, discuss,
          archive and restore tickets in active databases.
        </li>
        <li><strong>Viewers</strong> can read databases shared with them.</li>
      </GuideList>

      <H2 id="create-database">Create an issue database</H2>
      <P>
        You need Cloudflare R2 storage. If the workspace has none,{" "}
        <InlineLink href="/docs/storage">connect storage</InlineLink> first.
      </P>
      <GuideSteps>
        <li>
          Choose <UiPath>New database</UiPath> in <UiPath>Issues</UiPath>. If you opened an R2 root
          under <UiPath>Issues</UiPath> in the sidebar, choose <UiPath>New → New database</UiPath>.
        </li>
        <li>
          Enter a <UiPath>Name</UiPath> and a <UiPath>Prefix</UiPath> such as <Code>WEB</Code>.
          Use 2–10 letters or digits, starting with a letter. Filestor capitalizes the prefix.
          Pick one that no board or issue database in the workspace uses, including archived ones.
        </li>
        <li>
          Choose the R2 root under <UiPath>Storage</UiPath>. The prefix and storage stay fixed
          for the life of the database.
        </li>
        <li>
          Under <UiPath>Viewer access</UiPath>, choose <UiPath>Selected groups only</UiPath> and
          check the groups that need access, or choose <UiPath>All workspace viewers</UiPath>.
          Choose <UiPath>Create database</UiPath>.
        </li>
      </GuideSteps>
      <P>
        To change the name or viewer access later, open <UiPath>Database settings</UiPath>,
        make your changes and choose <UiPath>Save settings</UiPath>.
      </P>

      <H2 id="tickets">Create and edit a ticket</H2>
      <P>
        Open a database and choose <UiPath>Create issue</UiPath>. Enter an{" "}
        <UiPath>Issue title</UiPath> of up to 240 characters. Pick an <UiPath>Issue type</UiPath>{" "}
        (Epic, Story, Task, Bug or Investigation) and choose <UiPath>Create issue</UiPath>.
        Follow the key beside <UiPath>Created</UiPath> to open the ticket, even if the current
        filters hide it from the list.
      </P>
      <P>
        Choose <UiPath>Edit issue</UiPath> to change the title or type, add a description,
        set the status, priority and due date, or assign an editor, admin or owner. Separate
        labels with commas. Choose <UiPath>Save changes</UiPath>. If someone else changed the
        same field, review its latest value and choose <UiPath>Keep my edit</UiPath> or{" "}
        <UiPath>Use latest</UiPath> for that field before saving.
      </P>
      <H3>Close or reopen a ticket</H3>
      <P>
        In <UiPath>Edit issue</UiPath>, set <UiPath>Status</UiPath> to a Done state for
        completed work or a Canceled state for work you decided to drop. To reopen the
        ticket, move it back to Backlog, Todo or In progress and choose <UiPath>Save changes</UiPath>.
      </P>
      <H3>Link notes and files</H3>
      <P>
        Paste workspace links from Notes or Files into the description. After you save, each
        reader sees the items they can open under <UiPath>Linked resources</UiPath>. A file
        link opens its containing folder. Everyone who can read the ticket can still see the
        link text in the description.
      </P>
      <H3>Discuss a ticket</H3>
      <P>
        Under <UiPath>Activity</UiPath>, write a comment and choose <UiPath>Comment</UiPath>.
        You can edit your own comments. Authors, admins and owners can choose{" "}
        <UiPath>Remove comment</UiPath> and confirm with <UiPath>Remove permanently</UiPath>.
        The text disappears and the activity shows <UiPath>Comment removed</UiPath>.
      </P>

      <H2 id="sub-issues">Break a ticket into sub-issues</H2>
      <P>
        Open the parent ticket and choose <UiPath>Add sub-issue</UiPath>. Any type can have
        children. If the search bug is <Code>WEB-1</Code>, its first two sub-issues are{" "}
        <Code>WEB-1.1</Code> and <Code>WEB-1.2</Code>. The next top-level ticket is{" "}
        <Code>WEB-2</Code>. Check the parent before creating a sub-issue. You can&apos;t change
        its parent or move it to another database later.
      </P>
      <H3>Suggest a breakdown for review</H3>
      <P>
        Under <UiPath>Activity</UiPath>, open <UiPath>Suggest sub-issues</UiPath>, enter up to
        50 titles, one per line, and choose <UiPath>Propose tasks</UiPath>. Under{" "}
        <UiPath>Review suggested tasks</UiPath>, check the tasks to create and choose{" "}
        <UiPath>Accept selected</UiPath>. Only the checked suggestions become sub-issues.
        You can accept the others later.
      </P>
      <H3>Read the progress count</H3>
      <P>
        <Code>1/2 closed</Code> means one of two direct, unarchived children is Done or Canceled.
        The breakdown shows how many finished and how many were canceled. Finishing all the
        children leaves the parent&apos;s status unchanged.
      </P>

      <H2 id="find">Find tickets</H2>
      <GuideList>
        <li>
          <UiPath>Hierarchy</UiPath> nests sub-issues under their parents. Use the arrow beside
          a ticket, <UiPath>Expand all</UiPath> or <UiPath>Collapse all</UiPath>.{" "}
          <UiPath>Flat</UiPath> lists tickets individually with their full keys.
        </li>
        <li>
          Search by key or title. In <UiPath>Filters</UiPath>, select one or more statuses,
          choose <UiPath>Assigned to me</UiPath> or <UiPath>Unassigned</UiPath> under{" "}
          <UiPath>Assignee</UiPath>, or use <UiPath>Closed</UiPath> to find Done and Canceled tickets.
        </li>
        <li>
          A parent marked <UiPath>Context</UiPath> shows where a match belongs. It doesn&apos;t
          count as a match. Remove individual filters or choose <UiPath>Clear all</UiPath> to
          clear the search and filters and restore your previous expansion choices.
        </li>
        <li>
          Use <UiPath>Sort</UiPath> to switch between <UiPath>Issue key</UiPath> and{" "}
          <UiPath>Recently updated</UiPath>. Choose a key or title to open the ticket.
        </li>
      </GuideList>

      <H2 id="workflow">Change the workflow</H2>
      <P>
        Owners and admins can open <UiPath>Database settings → Workflow states</UiPath> to
        add, rename, reorder or remove states. Keep at least one state in each category
        (Backlog, Todo, In progress, Done and Canceled). Check <UiPath>Default</UiPath> beside
        existing states to filter the initial list. When removing a state, choose where to
        move its tickets, including archived ones. Choose <UiPath>Save workflow</UiPath>.
      </P>

      <H2 id="archive">Archive and restore</H2>
      <GuideList>
        <li>
          On a ticket, <UiPath>Archive</UiPath> hides it from the usual list and keeps its
          status and key. Its active sub-issues stay available. Use{" "}
          <UiPath>Filters → Show archived</UiPath>, open the ticket and choose <UiPath>Restore</UiPath>.
        </li>
        <li>
          In <UiPath>Database settings</UiPath>, owners and admins can choose{" "}
          <UiPath>Archive database</UiPath> to pause work on all its tickets. Turn on{" "}
          <UiPath>Show archived</UiPath> in the database directory, open the database
          settings and choose <UiPath>Restore database</UiPath>.
        </li>
        <li>
          To remove an archived database and all its tickets for good, choose{" "}
          <UiPath>Delete database</UiPath> and confirm with <UiPath>Delete permanently</UiPath>.
          Linked board issues remain on their board.
        </li>
      </GuideList>

      <H2 id="limits">Limits</H2>
      <GuideList>
        <li>100 issue databases per workspace, including archived databases.</li>
        <li>10,000 tickets per database, including sub-issues and archived tickets.</li>
        <li>32 levels, counting the top-level ticket.</li>
        <li>1,000 comments per ticket.</li>
      </GuideList>
      <P>For automation, see the <InlineLink href="/docs/api/issues">Issues API</InlineLink>.</P>
    </DocsArticle>
  );
}
