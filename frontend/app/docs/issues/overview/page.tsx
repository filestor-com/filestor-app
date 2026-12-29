import { Code, DocsArticle, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";
import { GuideContents } from "@/app/docs/_components/guide-contents";

export const metadata = {
  title: "Issues overview - Filestor Docs",
};

export default function IssuesOverview() {
  return (
    <DocsArticle
      title="Issues overview"
      description="Keep a report and its follow-up tasks together, from the first question through verification."
    >
      <P>
        Open <InlineLink href="/issues">Issues</InlineLink> and choose a database. Each database
        has a prefix and workflow. Owners and admins can create one on Cloudflare R2. Editors
        can then choose <UiPath>Create issue</UiPath> to file a ticket.
      </P>
      <H2 id="breakdown">From a report to a fix</H2>
      <P>
        For a report like <Code>WEB-1</Code>, “Search misses new files”, choose{" "}
        <UiPath>Add sub-issue</UiPath> to track a smaller task such as reproducing the problem.
        The child gets a key like <Code>WEB-1.1</Code>. Use <UiPath>Hierarchy</UiPath> to see
        both together.
      </P>
      <P>
        If the team schedules a fix on a board, link the board issue to the report.
        You can finish the fix on the board and keep the original report open for testing.
      </P>
      <GuideContents overview="/docs/issues/overview" />
    </DocsArticle>
  );
}
