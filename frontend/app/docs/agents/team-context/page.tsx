import { Code, DocsArticle, GuideSteps, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = { title: "Team Context - Filestor Docs" };

export default function TeamContextGuide() {
  return <DocsArticle title="Team Context" description="Give agents shared instructions before they work on Notes, Files, Issues or Boards in a Team workspace.">
    <H2 id="setup">Create the shared list</H2>
    <GuideSteps>
      <li>Sign in as a workspace owner or admin. Open <InlineLink href="/agents">Agents</InlineLink> and choose an R2 volume everyone in the workspace can read. Use <UiPath>+</UiPath> to add storage if needed.</li>
      <li>Choose <UiPath>New → Create Team Context</UiPath>. Each workspace can have one team database. It can share a volume with <InlineLink href="/docs/agents/your-context">Your Context</InlineLink> or use a different one.</li>
      <li>Open <InlineLink href="/agent-context/team">Team Context</InlineLink> under that volume and choose <UiPath>Add instruction</UiPath>.</li>
      <li>Select <UiPath>Boards</UiPath>, set priority to 1 and enter “Link the pull request before moving a card to Done.” Choose <UiPath>Save</UiPath>.</li>
    </GuideSteps>
    <P>All members can read this list. Owners and admins can edit an instruction, change its priority with the arrows or confirm deletion. Each row shows the last editor and time. Instructions stay when an editor leaves.</P>
    <H2 id="access">Give an agent access</H2>
    <P>In <InlineLink href="/settings/api-tokens">Settings → API Tokens</InlineLink>, start a new token preview. Select your workspace and a template such as <UiPath>Board agent</UiPath>. Choose <UiPath>Read team context</UiPath> and review the permissions before you confirm. Replace the old token in the agent and revoke it when no longer needed.</P>
    <P>Leave <UiPath>Read your agent context</UiPath> unchecked for a shared agent. If you enable both, the same agent can see both lists. Keep personal guidance out of shared output.</P>
    <H2 id="priority">Which instruction wins?</H2>
    <P>Team instructions come first, even at priority 5 when your personal preference has priority 1. In the example above, an agent should wait for the pull request even if you prefer to mark work Done as soon as tests pass.</P>
    <P>Within one list and type, priority 1 comes first. Ties keep creation order. If instructions from different types in one list cannot be reconciled, the agent should stop and ask for clarification. Instructions never grant permissions.</P>
    <H2 id="policy">Require team instructions</H2>
    <P>Access starts as Optional. Before changing it, replace tokens used for Notes, Files, Issues or Boards with tokens that can read Team Context. As owner, choose <UiPath>Require Team Context</UiPath> and confirm. Tokens without that access will stop working on these resources, even when the list is empty.</P>
    <P>Agents must acknowledge matching instructions before work. This confirms receipt. Filestor cannot check whether an agent follows the instructions. Choose <UiPath>Make optional</UiPath> and confirm to allow tokens without team access again.</P>
    <H2 id="recovery">Resolve a blocked operation</H2>
    <P>On HTTP 428 the operation has paused. Review all guidance before resubmitting. An empty list clears previous guidance. Stop on HTTP 503 and check storage or shorten oversized lists. Each instruction can contain up to 500 characters. The editor shows the remaining bytes for the list.</P>
    <P>When a downgrade takes effect, team access is suspended. Replace affected tokens without <Code>context:team:read</Code>. The owner can delete retained entries and detach the empty database under Agents. Upgrading restores a retained list and its policy.</P>
    <P>To remove the database on Team, make the policy Optional and delete all entries, then choose <UiPath>Detach Team Context</UiPath> on its volume. See the <InlineLink href="/docs/api/workspace#list-team-context">Team Context API</InlineLink> for the read operation and response codes.</P>
  </DocsArticle>;
}
