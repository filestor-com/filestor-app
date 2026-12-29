import { Code, DocsArticle, GuideList, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "GitHub on boards - Filestor Docs",
};

export default function BoardGitHubGuide() {
  return (
    <DocsArticle
      title="GitHub on boards"
      description="Show pull requests on the issues they belong to, with their checks, and let opening and merging them move the issue."
    >
      <P>
        Pull requests appear on the board issue whose key they name, as soon as a GitHub account is
        connected in <InlineLink href="/settings/integrations">Settings → Integrations</InlineLink>:
        choose <UiPath>Connect GitHub account</UiPath>, install the Filestor app on GitHub, and pick the
        repositories it may read. There&apos;s nothing to set up on the board. Filestor only reads from
        GitHub; it never changes anything there.
      </P>

      <H2 id="pull-requests">Pull requests on issues</H2>
      <P>
        Name an issue key in a pull request&apos;s branch or title, such as the branch{" "}
        <Code>ada/ops-42-retry-upload</Code> or the title <Code>OPS-42: retry failed uploads</Code>.
        Case doesn&apos;t matter, but the key must stand alone: <Code>OPS-421</Code> doesn&apos;t match{" "}
        <Code>OPS-42</Code>. A pull request belongs to one issue: the first key in its branch, otherwise
        in its title. There&apos;s no per-board repository setting.
      </P>
      <GuideList>
        <li>
          The issue&apos;s <UiPath>Pull requests</UiPath> section lists each one with its state (
          <UiPath>Open</UiPath>, <UiPath>Draft</UiPath>, <UiPath>Merged</UiPath> or{" "}
          <UiPath>Closed</UiPath>) and its checks. The card shows a summary such as{" "}
          <Code>2 PRs · 1 open, 1 merged · 1 failing</Code>.
        </li>
        <li>
          An open or draft pull request moves the issue to <UiPath>In progress</UiPath>, and a merged
          one moves it to <UiPath>Done</UiPath>: the board&apos;s first column of that category, unless
          the issue is already in one. It never moves an issue backward or out of{" "}
          <UiPath>Done</UiPath> or <UiPath>Canceled</UiPath>, and a status you set by hand afterwards
          stands.
        </li>
        <li>
          Owners and admins can choose <UiPath>Hide pull request…</UiPath> to take a wrongly linked pull
          request off an issue.
        </li>
        <li>
          Use the <UiPath>Pull requests</UiPath> filter, or the <UiPath>With open PRs</UiPath> and{" "}
          <UiPath>Failing checks</UiPath> counts, to find issues by their pull requests.
        </li>
      </GuideList>

      <H2 id="panel">Linked repositories in Board settings</H2>
      <P>
        Owners and admins can open <UiPath>Board settings</UiPath> on the board; its{" "}
        <UiPath>GitHub</UiPath> section lists the repositories whose
        pull requests link to it, and the GitHub account each is read with. A repository appears there
        by itself when its first pull request names one of the board&apos;s keys. The list is read-only.
      </P>

      <H2 id="restore-access">Restore GitHub access</H2>
      <P>
        A workspace owner or admin manages the connection. The deployment needs a configured
        GitHub App. Use a GitHub account that can manage its installation and select the repository.
        If the organization requires approval, wait for its administrator to approve the installation.
      </P>
      <GuideList>
        <li>
          In <UiPath>Settings → Integrations</UiPath>, choose <UiPath>Manage</UiPath> by the GitHub
          account. Check <UiPath>Repositories</UiPath> for the repository and <UiPath>General</UiPath>{" "}
          for missing permissions. Filestor checks for read access to Issues, Pull requests, Checks,
          Commit statuses and Metadata.
        </li>
        <li>
          Approve missing permissions or add the repository to the installation on GitHub.
          Choose <UiPath>Check now</UiPath> in Filestor. If the status is <UiPath>Unreachable</UiPath>,
          check again later. That status means Filestor could not verify access.
        </li>
        <li>
          <UiPath>Disconnect</UiPath> removes the account from this workspace. The app stays installed
          on GitHub. Filestor keeps previously linked pull requests, which may be out of date.
          Use <UiPath>Connect GitHub account</UiPath> again for the same installation.
          For an installation marked <UiPath>Removed</UiPath>, choose <UiPath>Reconnect</UiPath>.
        </li>
        <li>
          Confirm the repository is available again. After the next update to a pull request naming
          the issue key, check the issue and <UiPath>Board settings → GitHub</UiPath>. The same pull
          request should update in place with one active repository link. Reconnecting alone does
          not guarantee an immediate refresh of old pull requests.
        </li>
      </GuideList>

      <H2 id="imported">Issues imported from GitHub</H2>
      <P>
        Importing GitHub issues onto a board was removed. Issues imported earlier became regular board
        issues: they kept their key, title, description, status, priority, assignee, due date and local
        comments, and everyone who can edit the board can change them. They no longer follow GitHub,
        and GitHub&apos;s own comments, labels and assignees weren&apos;t kept. Their repository&apos;s
        pull requests link by issue key, like any other.
      </P>

      <H2 id="agents">Agents</H2>
      <P>
        Coding agents such as Claude Code and Codex can work on board issues with an API token. Their
        changes are marked <UiPath>via</UiPath> and the tool&apos;s name, and a pull request named after
        the issue shows on it like anyone else&apos;s. To set one up, follow{" "}
        <InlineLink href="/docs/board/agents">Coding agents on boards</InlineLink>.
      </P>
    </DocsArticle>
  );
}
