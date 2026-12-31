import { DocsArticle, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";
import { GuideContents } from "@/app/docs/_components/guide-contents";

export const metadata = {
  title: "Boards overview - Filestor Docs",
};

export default function BoardsOverview() {
  return (
    <DocsArticle
      title="Boards overview"
      description="Organize work into columns, assign it to teammates and follow each issue through the workflow."
    >
      <P>
        Open <InlineLink href="/board">Boards</InlineLink> and choose a board. Use{" "}
        <UiPath>List</UiPath> to compare priorities, assignees and due dates. Switch to{" "}
        <UiPath>Board</UiPath> to see the same issues grouped by status. Editors can move
        a card to change its status.
      </P>
      <H2 id="work">Bring work onto a board</H2>
      <P>
        Choose <UiPath>Create issue</UiPath> for a task your team plans to work on. If it
        addresses an existing report, you can{" "}
        <InlineLink href="/docs/issues/board">link it to a ticket in Issues</InlineLink>.
        If you planned the work in a Kanban note, use <UiPath>Copy into Board</UiPath> on the
        note to create a one-time copy of its cards.
      </P>
      <GuideContents overview="/docs/board/overview" />
    </DocsArticle>
  );
}
