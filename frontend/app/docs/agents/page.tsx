import { DocsArticle, GuideSteps, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";
import { GuideContents } from "@/app/docs/_components/guide-contents";

export const metadata = {
  title: "Agents overview - Filestor Docs",
};

export default function AgentsOverview() {
  return (
    <DocsArticle
      title="Agents overview"
      description="A Local Drive Agent makes folders on a computer available to your workspace while the files stay on that machine."
    >
      <P>
        The computer must be online and running the agent when you need the files. For
        tools that work on tasks in a project, see{" "}
        <InlineLink href="/docs/board/agents">Coding agents on boards</InlineLink>.
      </P>
      <H2 id="setup">Set up a local folder</H2>
      <GuideSteps>
        <li>Set up a Cloudflare Tunnel for direct downloads. Every Local Drive Agent needs one.</li>
        <li>
          As an owner or admin, open <InlineLink href="/settings/storage">Settings → Storage</InlineLink>.
          Under <UiPath>Add storage</UiPath>, choose <UiPath>Local Drive Agent</UiPath> and enter
          the agent name and tunnel hostname.
        </li>
        <li>Run the installer on the machine with the files. Once it appears online, attach an allowed folder as a storage root.</li>
      </GuideSteps>
      <GuideContents overview="/docs/agents" />
    </DocsArticle>
  );
}
