import { DocsArticle, GuideSteps, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Log out - Filestor Docs",
};

export default function LogOutGuide() {
  return (
    <DocsArticle
      title="Log out"
      description="End your current browser session before leaving a shared computer or signing in with a different account."
    >
      <GuideSteps>
        <li>Wait for uploads to finish and check that open notes show <UiPath>Saved</UiPath>.</li>
        <li>Open the account menu at the top right and choose <UiPath>Log out</UiPath>.</li>
        <li>Wait for the public home page. If you see a sign-out error, check your connection and try again.</li>
      </GuideSteps>
      <H2 id="session">What changes when you log out</H2>
      <P>
        A successful sign-out clears the recent items shown on Home in this browser.
        Your files and workspace memberships stay in place. To move between workspaces
        on the same account, you can <InlineLink href="/docs/workspaces#switch">switch workspaces</InlineLink>
        {" "}while signed in.
      </P>
      <P>
        Other browser sessions and API tokens can remain active. To stop a script from using
        a token, <InlineLink href="/docs/cookbook/api/manage-tokens">revoke the token</InlineLink>.
      </P>
    </DocsArticle>
  );
}
