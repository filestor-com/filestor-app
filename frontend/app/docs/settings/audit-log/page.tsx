import { Code, DocsArticle, GuideList, GuideSteps, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Audit log - Filestor Docs",
};

export default function AuditLogGuide() {
  return (
    <DocsArticle
      title="Audit log"
      description="Look up changes to files, membership and settings in the active workspace."
    >
      <P>
        Owners and admins can open <InlineLink href="/settings/audit-log">Settings → Audit log</InlineLink>.
        If you belong to several workspaces, check the workspace name in the sidebar first.
      </P>

      <H2 id="filter">Find an event</H2>
      <GuideSteps>
        <li>
          Under <UiPath>Events</UiPath>, open <UiPath>Filter</UiPath> and choose an action.
          For example, choose <UiPath>Changed member role</UiPath> to investigate a change
          in someone&apos;s workspace access.
        </li>
        <li>
          Check the time and target to find the change. Use <UiPath>Next</UiPath> for older
          events and <UiPath>Previous</UiPath> to go back.
        </li>
        <li>
          Choose <UiPath>All actions</UiPath> to see what else happened around that time.
          Changing the filter takes you back to the first page.
        </li>
      </GuideSteps>

      <H2 id="event">Read an event</H2>
      <GuideList>
        <li><UiPath>When</UiPath> and <UiPath>Action</UiPath> show when the change happened and what changed.</li>
        <li>
          <UiPath>Actor</UiPath> shows a shortened user ID and role, or <Code>system</Code>
          {" "}when the event has no user ID.
        </li>
        <li>
          <UiPath>Target</UiPath> identifies the affected item when available. Hover over a
          shortened target ID to see the full value.
        </li>
        <li><UiPath>Details</UiPath> shows any extra information recorded for that action.</li>
      </GuideList>

      <H2 id="export">Keep a copy</H2>
      <P>
        Filestor removes older events according to the platform&apos;s retention setting.
        To save a CSV or narrow the results by time or person, follow the API cookbook recipe{" "}
        <InlineLink href="/docs/cookbook/api/export-the-audit-log">Export the audit log</InlineLink>.
      </P>
    </DocsArticle>
  );
}
