import { DocsArticle, GuideSteps, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Integrations - Filestor Docs",
};

export default function IntegrationsGuide() {
  return (
    <DocsArticle
      title="Integrations"
      description="Connect GitHub to the workspace so teammates can follow pull requests from board issues."
    >
      <P>
        Workspace owners and admins manage connections in{" "}
        <InlineLink href="/settings/integrations">Settings → Integrations</InlineLink>.
        Filestor reads GitHub data. Everyone who can read a board can see pull request
        information shown on its issues.
      </P>
      <H2 id="connect">Connect GitHub</H2>
      <GuideSteps>
        <li>Choose <UiPath>Connect GitHub account</UiPath>, then <UiPath>Continue to GitHub</UiPath>.</li>
        <li>On GitHub, choose where to install the Filestor app and which repositories it can read.</li>
        <li>
          Back in Filestor, check the account and repository list. Choose{" "}
          <UiPath>Continue</UiPath>, then <UiPath>Done</UiPath>.
        </li>
      </GuideSteps>
      <P>
        Use the board issue key in a branch name or pull request title. See{" "}
        <InlineLink href="/docs/board/github">GitHub on boards</InlineLink> for matching and status changes.
      </P>
      <H2 id="manage">Check or disconnect an account</H2>
      <P>
        Choose <UiPath>Manage</UiPath> beside the account. Review <UiPath>Repositories</UiPath>
        {" "}and choose <UiPath>Check now</UiPath> to refresh the installation status.
        If a repository is missing, <InlineLink href="/docs/board/github#restore-access">check GitHub access</InlineLink>.
      </P>
      <P>
        Under <UiPath>General → Danger zone</UiPath>, choose <UiPath>Disconnect</UiPath> and
        confirm to remove the account from this workspace. The app stays installed on GitHub
        until you uninstall it there.
      </P>
    </DocsArticle>
  );
}
