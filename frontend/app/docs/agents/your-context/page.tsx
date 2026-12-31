import { Code, DocsArticle, GuideList, GuideSteps, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Your Context - Filestor Docs",
};

export default function YourContextGuide() {
  return (
    <DocsArticle
      title="Your Context"
      description="Save personal instructions once and let Filestor deliver them to your AI agents before they work in this workspace."
    >
      <H2 id="storage">Choose storage</H2>
      <P>
        Open <InlineLink href="/agents">Agents</InlineLink> and expand the volume that contains{" "}
        <InlineLink href="/agent-context">Your Context</InlineLink>. If it&apos;s already there, you can start adding instructions.
      </P>
      <P>
        For first-time setup, a workspace owner or admin chooses one R2 volume under <UiPath>Agents</UiPath> and selects{" "}
        <UiPath>New → Create Agent Context</UiPath>. If there are no volumes,{" "}
        <InlineLink href="/settings/storage">add R2 storage</InlineLink> first. The workspace has one personal Agent Context
        database. Each member has a private list in that database. Only you can edit yours.
        <InlineLink href="/docs/agents/team-context">Team Context</InlineLink> uses a separate database.
        If both instructions apply, team guidance takes precedence.
      </P>
      <H2 id="add">Add an instruction</H2>
      <GuideSteps>
        <li>Open <UiPath>Your Context</UiPath> and select <UiPath>Add instruction</UiPath>.</li>
        <li>Choose a <UiPath>Type</UiPath> and set <UiPath>Priority</UiPath>. Use 1 for the highest priority.</li>
        <li>Enter an <UiPath>Instruction</UiPath> of up to 500 characters and select <UiPath>Save</UiPath>.</li>
      </GuideSteps>
      <P>The editor shows how many bytes remain in the list. If your list is over the limit, shorten or remove an instruction before adding more.</P>
      <H2 id="examples">Choose the right type</H2>
      <GuideList>
        <li><strong>Notes</strong> — “End meeting notes with action items and an owner for each one.”</li>
        <li><strong>Files</strong> — “Ask before replacing an existing file.”</li>
        <li><strong>Issues</strong> — “Include steps to reproduce the bug and the expected result.”</li>
        <li><strong>Boards</strong> — “Link the pull request before moving a board issue to Done.”</li>
      </GuideList>
      <P>
        Use Issues for workspace issues and Boards for issues on a board. Linking a workspace issue to a board
        uses both types. Editing a Markdown file uses both Notes and Files.
      </P>
      <H2 id="connect">Let your agent read your instructions</H2>
      <P>
        In <InlineLink href="/settings/api-tokens">Settings → API Tokens</InlineLink>,{" "}
        <InlineLink href="/docs/cookbook/api/create-a-token">create an API token</InlineLink> for this workspace.
        Select the permissions needed for the task and also choose <UiPath>Read your agent context</UiPath>{" "}
        (<Code>context:read</Code>). This option lets the agent read all four types. A token issued by another
        account reads that account&apos;s list. Keep secrets out of instructions.
      </P>
      <P>
        Configure your <InlineLink href="/docs/board/agents">coding agent</InlineLink> with the token.
        Ask it to work on a task. Filestor sends matching instructions before the operation runs.
        The agent reviews them, adjusts its request if needed and sends the current revision with the request.
        If nothing matches, the operation can proceed immediately. Guidance cannot grant extra permissions.
      </P>
      <H2 id="manage">Change priority, edit or delete</H2>
      <P>
        Instructions appear by type, then by priority. Use the up or down arrow to change a priority by one.
        Several instructions can share a priority. The oldest comes first when priorities match.
        Select the instruction text to edit and <UiPath>Save</UiPath>, or choose <UiPath>Delete</UiPath> and
        confirm with <UiPath>Delete instruction</UiPath>. The next request checks the updated list.
      </P>
      <H2 id="troubleshooting">If the agent misses an instruction</H2>
      <GuideList>
        <li>Check that you saved the instruction in the right workspace and chose the type that matches the task.</li>
        <li>
          Check the token for <Code>context:read</Code>. Templates omit it. If the grant is missing,
          create a token with the grant and update the agent&apos;s environment.
        </li>
        <li>
          If the agent reports HTTP 428, the operation is paused. A compatible client must show the guidance and
          send the reviewed revision. See the <InlineLink href="/docs/api/cli#output">command-line guide</InlineLink> or the <InlineLink href="/docs/api/workspace#list-agent-context">Agent Context API</InlineLink>.
        </li>
        <li>
          For MCP clients that support instructions, include <Code>read-sensitive</Code> in{" "}
          <Code>FILESTOR_MCP_EXPOSURE</Code> to allow the model to see private guidance. This also enables other
          sensitive reads. Restrict the operations available to the agent with <Code>FILESTOR_MCP_OPERATIONS</Code>.
        </li>
        <li>If the lookup fails, stop and check access to the selected R2 volume before trying again.</li>
      </GuideList>
    </DocsArticle>
  );
}
