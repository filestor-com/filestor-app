import { Callout, Code, DocsArticle, GuideList, GuideSteps, H2, H3, InlineLink, P, Pre, UiPath } from "@/app/docs/_components/docs-components";
import { cookbookCodeBlock } from "@/app/docs/cookbook/_cookbook";

export const metadata = {
  title: "Coding agents on boards - Filestor Docs",
};

// Both snippets are read from the Connect a coding agent recipe, so the two pages can't disagree
// (docs/design/docs-board-coding-agents.md).
const RECIPE = "/docs/cookbook/agents/connect-a-coding-agent";

export default function BoardCodingAgentsGuide() {
  const exportsBlock = cookbookCodeBlock("agents", "connect-a-coding-agent", "sh");
  const instructions = cookbookCodeBlock("agents", "connect-a-coding-agent", "markdown");
  return (
    <DocsArticle
      title="Coding agents on boards"
      description="Have Claude Code, Codex or another coding agent work your board's issues, step by step: create its token, set its environment, paste the board instructions into AGENTS.md or CLAUDE.md, and give it work."
    >
      <P>
        A coding agent can work a board the way a teammate works an issue tracker. It picks up the
        issues assigned to it, moves each one to <UiPath>In progress</UiPath>, comments as it goes,
        asks you a question when it needs a decision, names its pull requests after the issue, and
        finishes the issue or hands it back. It does this through the Filestor API with a token you
        give it, and everything it does shows on the board with the tool&apos;s name, such as{" "}
        <UiPath>via Claude Code</UiPath>.
      </P>
      <Callout>
        This page is about AI coding agents such as Claude Code and Codex. The Filestor agent that
        serves folders from your own machine is covered in{" "}
        <InlineLink href="/docs/agents/linux">Install on Linux</InlineLink>.
      </Callout>

      <H2 id="before">Before you start</H2>
      <GuideList>
        <li>A board to work on (<InlineLink href="/docs/board">Boards and issues</InlineLink>).</li>
        <li>The editor, admin or owner role in the board&apos;s workspace. Viewers can&apos;t create the token.</li>
        <li>
          A coding agent that can run shell commands, such as Claude Code or Codex, on a machine with{" "}
          <Code>curl</Code> and <Code>jq</Code> and access to the internet.
        </li>
        <li>
          A decision on whose name the work goes under. A token acts as the person who creates it, so
          if you create it, the agent&apos;s work shows as yours with the tool beside your name. To give
          the agent its own name, invite a separate Filestor account for it as an editor, and do step 1
          signed in as that account.
        </li>
      </GuideList>

      <H2 id="set-up">Set up the agent</H2>

      <H3>Step 1. Create a token for the agent</H3>
      <GuideSteps>
        <li>Open <InlineLink href="/settings/api-tokens">Settings → API Tokens</InlineLink>.</li>
        <li>Choose <UiPath>New token preview</UiPath>.</li>
        <li>Under <UiPath>Choose a workspace</UiPath>, pick the workspace that has the board.</li>
        <li>
          In <UiPath>Token name</UiPath>, say which agent and machine will use it, such as{" "}
          <Code>claude-code-laptop</Code>.
        </li>
        <li>
          Under <UiPath>Template</UiPath>, choose <UiPath>Board agent</UiPath>. It lets the
          agent read boards and create, change, comment on and assign issues, and nothing else: it
          can&apos;t create boards or touch your files.
        </li>
        <li>
          For shared agents, choose <UiPath>Read team context</UiPath> in a Team workspace.
          See <InlineLink href="/docs/agents/team-context">Team Context</InlineLink> for setup and precedence.{" "}
          Optionally select <UiPath>Read your agent context</UiPath> to let the agent read your instructions
          for all four types in this workspace. An owner or admin chooses one R2 volume under{" "}
          <InlineLink href="/agents">Agents</InlineLink> and selects <UiPath>New → Create Agent Context</UiPath>.
          Open <InlineLink href="/agent-context">Your Context</InlineLink> under that volume to manage your private list.
          Filestor automatically presents matching instructions before board work. A token created by a separate account reads that account&apos;s instructions.
        </li>
        <li>Set the <UiPath>Expiry</UiPath> to cover the work: 30 days by default, at most 90.</li>
        <li>
          Choose <UiPath>Review selection</UiPath>, check the summary, choose{" "}
          <UiPath>Continue to verification</UiPath>, confirm it&apos;s you, then choose{" "}
          <UiPath>Create token</UiPath>.
        </li>
        <li>
          In the <UiPath>Token created</UiPath> dialog, choose <UiPath>Copy token</UiPath>. It&apos;s shown
          only once. Keep it for step 3 and don&apos;t paste it anywhere else.
        </li>
      </GuideSteps>

      <H3>Step 2. Find the board&apos;s ID</H3>
      <GuideSteps>
        <li>Open the board in Filestor.</li>
        <li>
          Copy the last part of the page&apos;s address. In{" "}
          <Code>https://app.filestor.com/board/3f9c…</Code>, the board ID is <Code>3f9c…</Code>.
        </li>
      </GuideSteps>

      <H3>Step 3. Give the agent its environment</H3>
      <P>
        Set these four variables in the terminal you&apos;ll start the agent from, filling in the token
        from step 1 and the board ID from step 2. In CI, store them as secrets instead.
      </P>
      <Pre>{exportsBlock}</Pre>
      <GuideList>
        <li><Code>FILESTOR_BASE_URL</Code> is the address of the Filestor app. Keep it as shown.</li>
        <li><Code>FILESTOR_API_TOKEN</Code> is the token. Never put it in the repository, a prompt, an issue or a chat.</li>
        <li><Code>BOARD_ID</Code> is the board from step 2.</li>
        <li>
          <Code>FILESTOR_CLIENT_LABEL</Code> is how the board names the tool. Start it with{" "}
          <Code>claude-code/</Code> to show <UiPath>Claude Code</UiPath>, or <Code>codex/</Code> to show{" "}
          <UiPath>Codex</UiPath>. Any other name shows as <UiPath>API</UiPath>.
        </li>
      </GuideList>

      <H3>Step 4. Tell the agent how to use the board</H3>
      <GuideSteps>
        <li>
          Open the instructions file your agent reads at the top of the repository:{" "}
          <Code>CLAUDE.md</Code> for Claude Code, <Code>AGENTS.md</Code> for Codex. Create it if it
          doesn&apos;t exist.
        </li>
        <li>Choose <UiPath>Copy</UiPath> on the block below and paste it into that file.</li>
        <li>
          Change the last rules to fit how your team works, for example the branch names or when an
          issue counts as done.
        </li>
        <li>Commit the file. It holds no secrets: it names the variables from step 3, not their values.</li>
      </GuideSteps>
      <Pre>{instructions}</Pre>

      <H3>Step 5. Check the connection</H3>
      <GuideSteps>
        <li>Start the agent from the terminal where you set the variables in step 3.</li>
        <li>
          Ask it: <Code>Check that you can reach the Filestor board: show me who you act as and the
          board&apos;s key and name.</Code>
        </li>
        <li>
          It should answer with your name (or the agent account&apos;s), the board&apos;s key, such as{" "}
          <Code>OPS</Code>, and its name. If it reports an error such as <Code>401</Code> or{" "}
          <Code>403</Code>, look the error up in{" "}
          <InlineLink href={`${RECIPE}#if-something-goes-wrong`}>Connect a coding agent</InlineLink>.
        </li>
      </GuideSteps>

      <H2 id="work">Give it work</H2>
      <GuideSteps>
        <li>
          On the board, put the issue in <UiPath>Todo</UiPath> and set its{" "}
          <UiPath>Assignee</UiPath> to the token&apos;s account: you, or the agent account. Write what
          you want done in the description, as you would for a teammate.
        </li>
        <li>Set a <UiPath>Priority</UiPath>. The agent takes the most urgent issue first.</li>
        <li>Ask the agent: <Code>Work the next issue on the Filestor board.</Code></li>
        <li>
          Watch the issue move to <UiPath>In progress</UiPath>, and the agent&apos;s comments arrive
          marked <UiPath>via</UiPath> and the tool&apos;s name.
        </li>
        <li>
          When it finishes, the issue moves to <UiPath>Done</UiPath>, or back to <UiPath>Todo</UiPath>{" "}
          with a comment saying why it couldn&apos;t. With GitHub connected, its pull request shows on
          the issue, and merging it moves the issue to <UiPath>Done</UiPath> (
          <InlineLink href="/docs/board/github">GitHub on boards</InlineLink>).
        </li>
      </GuideSteps>

      <H2 id="questions">Answer its questions</H2>
      <GuideSteps>
        <li>
          When the agent needs a decision, it asks a question on the issue and stops work on it. The
          issue shows <UiPath>Needs input</UiPath>; the board&apos;s <UiPath>Needs input</UiPath> count
          lists every such issue.
        </li>
        <li>Open the issue and reply under <UiPath>Comments</UiPath>.</li>
        <li>
          If the token is on your own account, your reply doesn&apos;t close the question, because you
          are its author too. Choose <UiPath>Mark answered</UiPath> after replying, or ask the agent to
          read your reply and mark it.
        </li>
        <li>Ask the agent to carry on with the issue.</li>
      </GuideSteps>

      <H2 id="watch">See what agents did</H2>
      <GuideList>
        <li>Each change and comment shows its author with <UiPath>via</UiPath> and the tool&apos;s name, on the issue and in the board&apos;s <UiPath>Activity</UiPath>.</li>
        <li>
          Set <UiPath>Filters</UiPath> → <UiPath>Last worked via</UiPath> to{" "}
          <UiPath>API &amp; agents</UiPath>, or choose the{" "}
          <UiPath>In progress · last via API &amp; agents</UiPath> count, to see what agents are
          working on.
        </li>
      </GuideList>

      <H2 id="stop">Stop an agent</H2>
      <GuideSteps>
        <li>Open <InlineLink href="/settings/api-tokens">Settings → API Tokens</InlineLink>.</li>
        <li>On the agent&apos;s token, choose <UiPath>Revoke token</UiPath> and confirm.</li>
      </GuideSteps>
      <P>
        Its next call is refused. Revoke the token at once if it ever appears in a chat, log, issue or
        commit, and create a new one.
      </P>

      <H2 id="more">More</H2>
      <P>
        The <InlineLink href="/docs/cookbook/agents">Agent workflows</InlineLink> cookbook shows the API
        calls behind each step:{" "}
        <InlineLink href={RECIPE}>Connect a coding agent</InlineLink>,{" "}
        <InlineLink href="/docs/cookbook/agents/work-an-issue-end-to-end">Work an issue end to end</InlineLink>,{" "}
        <InlineLink href="/docs/cookbook/agents/ask-a-person-a-question">Ask a person a question</InlineLink>,{" "}
        <InlineLink href="/docs/cookbook/agents/link-pull-requests-to-issues">Link pull requests to issues</InlineLink>{" "}
        and <InlineLink href="/docs/cookbook/agents/run-agents-from-ci">Run agents from CI</InlineLink>.
      </P>
    </DocsArticle>
  );
}
