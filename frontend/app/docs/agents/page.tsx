import { DocsArticle, GuideSteps, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";
import { GuideContents } from "@/app/docs/_components/guide-contents";

export const metadata = {
  title: "Agents overview - Filestor Docs",
};

export default function AgentsOverview() {
  return (
    <DocsArticle
      title="Agents overview"
      description="Use Your Context and Team Context to give AI agents instructions before they work on your notes, files, issues or boards. A Local Drive Agent connects a folder on your computer to Filestor."
    >
      <H2 id="your-context">Give an AI agent instructions</H2>
      <GuideSteps>
        <li>
          Open <InlineLink href="/agents">Agents</InlineLink>. If you see <UiPath>Your Context</UiPath> under a volume,
          open it. Otherwise, ask a workspace owner or admin to select an R2 volume and choose{" "}
          <UiPath>New → Create Agent Context</UiPath>. Each workspace uses one volume for personal instructions.
        </li>
        <li>
          In <InlineLink href="/agent-context">Your Context</InlineLink>, choose <UiPath>Add instruction</UiPath>.
          Set <UiPath>Type</UiPath> to <UiPath>Boards</UiPath> and <UiPath>Priority</UiPath> to 1.
        </li>
        <li>
          Enter “Before moving a board issue to Done, link the pull request that fixes it.” Choose <UiPath>Save</UiPath>.
        </li>
        <li>
          In <InlineLink href="/settings/api-tokens">Settings → API Tokens</InlineLink>, choose <UiPath>New token preview</UiPath>. Select your workspace, name the token and choose{" "}
          <UiPath>Board agent</UiPath>. Also select{" "}
          <UiPath>Read your agent context</UiPath>.
        </li>
        <li>
          Choose <UiPath>Review selection</UiPath> and finish{" "}
          <InlineLink href="/docs/cookbook/api/create-a-token">creating your token</InlineLink>. Set it as{" "}
          <UiPath>FILESTOR_API_TOKEN</UiPath> in your <InlineLink href="/docs/board/agents">coding agent&apos;s environment</InlineLink>.
          Keep the token out of chat and source files.
        </li>
      </GuideSteps>
      <H2 id="before-work">What happens when the agent starts work?</H2>
      <P>
        Ask the agent to move a board issue to Done. Filestor automatically sends your Boards instructions
        before the operation runs. The agent can check for the pull request and ask you for the link if
        it&apos;s missing. Saving an instruction doesn&apos;t start a task or enforce a rule.
      </P>
      <P>
        Your instructions are private to you in this workspace and agents using your authorized tokens.
        See <InlineLink href="/docs/agents/your-context">Manage your instructions</InlineLink> for other examples,
        priorities and help if an agent misses an instruction.
      </P>
      <H2 id="team-context">Share instructions with your team</H2>
      <P>In a Team workspace, owners and admins can create a separate list under Agents. Team instructions take precedence when personal preferences conflict. See <InlineLink href="/docs/agents/team-context">Set up Team Context</InlineLink> to give agents access or require acknowledgement.</P>
      <H2 id="setup">Set up a local folder</H2>
      <P>
        A Local Drive Agent makes folders available while the files stay on your computer.
        The computer must be online and running the agent when you need the files.
      </P>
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
