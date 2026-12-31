import { DocsArticle, GuideSteps, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "API Tokens - Filestor Docs",
};

export default function ApiTokensGuide() {
  return (
    <DocsArticle
      title="API Tokens"
      description="Give an AI agent or script access to Filestor, review what it asks to do and revoke its access."
    >
      <H2 id="create">Create a token</H2>
      <P>
        Each token acts as you and stays tied to your membership in the workspace you choose.
        Give each agent or script its own token so you can revoke access independently.
      </P>
      <GuideSteps>
        <li>Open <InlineLink href="/settings/api-tokens">Settings → API Tokens</InlineLink> and choose <UiPath>New token preview</UiPath>.</li>
        <li>Choose the workspace, name the token after the agent or script and set an expiry.</li>
        <li>
          Choose a <UiPath>Template</UiPath>. For example, choose <UiPath>Issues and boards</UiPath> to link issues to boards.
          Choose <UiPath>Workspace read-only</UiPath> for a report across notes, files, issues and boards.
          See <InlineLink href="/docs/cookbook/api/token-use-cases">which template fits your task</InlineLink>.
        </li>
        <li>
          To give an agent your instructions before it works, also select <UiPath>Read your agent context</UiPath>{" "}
          below the template. This lets it read all four types in{" "}
          <InlineLink href="/docs/agents/your-context">Your Context</InlineLink>.
        </li>
        <li>Choose <UiPath>Review selection</UiPath>, check the permissions and choose <UiPath>Continue to verification</UiPath>.</li>
        <li>
          Verify your identity and choose <UiPath>Create token</UiPath>. Copy the token now and save it in your
          agent&apos;s secret store. Filestor shows it only once.
        </li>
      </GuideSteps>
      <P>
        Follow <InlineLink href="/docs/cookbook/api/create-a-token">Create a token</InlineLink> to test the connection.
        If tokens are turned off, ask the person running your Filestor installation about enabling them.
      </P>

      <H2 id="customize">Adjust individual permissions</H2>
      <P>
        Open <UiPath>Customize permissions</UiPath> if the template grants too much or you need another permission.
        Account-wide permissions require a separate opt-in and can affect your other workspaces.
        Choosing a different template replaces custom permissions and keeps your context choices.
        In a Team workspace, select <UiPath>Read team context</UiPath> for shared guidance. Required policy
        selects this for covered operations. Leave personal access unchecked for shared agents. See{" "}
        <InlineLink href="/docs/agents/team-context">Team Context</InlineLink>.
      </P>
      <P>
        Notes use file permissions. Both <UiPath>Files read and write</UiPath> and <UiPath>Workspace agent</UiPath>{" "}
        allow deleting notes and files. Creating boards requires <UiPath>Board manager</UiPath> or the corresponding
        management permission.
      </P>

      <P>
        A disabled template needs a permission your current role or server can&apos;t grant.
        Some actions, such as deleting a board or changing access to an issue database,
        require you to sign in and use the app.
      </P>

      <H2 id="requests">Review a request</H2>
      <P>
        Under <UiPath>Token action requests</UiPath>, check the workspace, token and requested action.
        Deny requests you didn&apos;t initiate. After you{" "}
        <InlineLink href="/docs/cookbook/api/handle-approval-requests">approve a request</InlineLink>,
        the agent or script must retry the action.
      </P>

      <H2 id="revoke">Revoke a token</H2>
      <P>
        Under <UiPath>Your tokens</UiPath>, check the workspace, permissions, expiry and last recorded use.
        If a token leaked or you no longer need it, choose <UiPath>Revoke token</UiPath> and confirm.
        Signing out leaves your tokens active. See{" "}
        <InlineLink href="/docs/cookbook/api/manage-tokens">Manage tokens</InlineLink> for scripted cleanup.
      </P>
    </DocsArticle>
  );
}
