import { Code, DocsArticle, GuideList, GuideSteps, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Link issues to a board - Filestor Docs",
};

export default function IssuesBoardGuide() {
  return (
    <DocsArticle
      title="Link issues to a board"
      description="Connect a ticket in Issues to the board work that addresses it, and follow the link in either direction."
    >
      <P>
        Suppose your <InlineLink href="/docs/issues">issue database</InlineLink> holds a bug report,{" "}
        <Code>WEB-1</Code>, called “Search misses new files”. Your team creates{" "}
        <Code>OPS-8</Code>, “Retry indexing after upload”, on a{" "}
        <InlineLink href="/docs/board">board</InlineLink>. Linking them lets you find the fix
        from the report. When the team marks <Code>OPS-8</Code> Done, you can keep{" "}
        <Code>WEB-1</Code> open until you verify the fix.
      </P>

      <H2 id="pair">Pair a database with a board</H2>
      <P>
        An owner or admin sets up the pair once. Each database can have one board and each
        board can have one database. Pairing keeps the existing access rules on both sides.
      </P>
      <GuideSteps>
        <li>Open <InlineLink href="/issues">Issues</InlineLink> and choose the database.</li>
        <li>Open <UiPath>Database settings</UiPath> and select an active board under <UiPath>Paired Board</UiPath>.</li>
        <li>Choose <UiPath>Save settings</UiPath>.</li>
      </GuideSteps>
      <P>
        If the board is missing, try <UiPath>More Boards</UiPath> when available. Check whether
        the board is archived or already paired with another database. Archiving a database
        keeps its pairing.
      </P>

      <H2 id="link">Add or remove links</H2>
      <P>
        Editors, admins and owners manage links from the board issue. Pairing a database
        or accepting suggested sub-issues won&apos;t create board issues for you.
      </P>
      <GuideSteps>
        <li>
          Open <InlineLink href="/board">Boards</InlineLink>, choose the paired board, then
          open the board issue. If the work is new,{" "}
          <InlineLink href="/docs/board#issues">create a board issue</InlineLink> first.
        </li>
        <li>
          Under <UiPath>Linked issues</UiPath>, choose <UiPath>Link issues</UiPath>.
          Search by title or full ticket key, including any dots, such as <Code>WEB-1.2</Code>.
        </li>
        <li>
          Check tickets to link them or uncheck them to remove links. Review the number to
          add and remove, then choose <UiPath>Save links</UiPath>. You can add up to 16 links
          and remove up to 16 in one save.
        </li>
      </GuideSteps>
      <P>
        One board issue can address several tickets, and several board issues can address
        the same ticket. Removing a link keeps both records. If someone else changed the links,
        review the latest list and choose <UiPath>Use latest links and keep my changes</UiPath>{" "}
        before saving again.
      </P>

      <H2 id="follow">Follow the work from Issues</H2>
      <GuideList>
        <li>
          Open a ticket and look under <UiPath>Linked board issues</UiPath> for the board name,
          issue key, title and status. Choose a row to open the board issue. Follow a ticket
          under <UiPath>Linked issues</UiPath> to return.
        </li>
        <li>
          In the ticket list, <UiPath>Links</UiPath> counts the unarchived board issues you
          can read that link directly to that ticket. A link to a sub-issue counts only on
          that sub-issue. If the count says <UiPath>Unknown</UiPath>, choose <UiPath>Retry counts</UiPath>.
        </li>
      </GuideList>

      <H2 id="disconnect">Change or disconnect a board</H2>
      <P>
        In <UiPath>Database settings</UiPath>, choose another board or <UiPath>No Board</UiPath>{" "}
        under <UiPath>Paired Board</UiPath>, then choose <UiPath>Save settings</UiPath>.
        Previous links stay hidden until you reconnect the original pair. Readers need access
        to both the ticket and the board issue to see a link.
      </P>
    </DocsArticle>
  );
}
