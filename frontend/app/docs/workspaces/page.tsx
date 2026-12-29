import { DocsArticle, GuideSteps, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Workspaces - Filestor Docs",
};

export default function WorkspacesGuide() {
  return (
    <DocsArticle
      title="Workspaces"
      description="Join a team, move between workspaces, or create a separate space for another project."
    >
      <H2 id="join">Join a workspace</H2>
      <GuideSteps>
        <li>Open the newest invitation email and follow its link.</li>
        <li>Sign in with the invited email address and accept the invitation.</li>
        <li>Check the workspace name at the top of the sidebar before adding files.</li>
      </GuideSteps>
      <P>
        Invitations expire after seven days. If yours expired or was canceled, ask an owner
        or admin for a new one. If you already joined, switch workspaces instead.
      </P>
      <H2 id="switch">Switch workspaces</H2>
      <P>
        Choose the workspace name at the top of the sidebar, then select another workspace.
        Filestor saves open notes and waits for file changes and uploads to finish. You can
        cancel a long upload. If a note can&apos;t be saved, you stay in the current workspace
        with your changes intact. See <InlineLink href="/docs/notes#save-recovery">Recover unsaved changes</InlineLink>.
      </P>
      <P>
        When the switch finishes, Home opens in the new workspace. The{" "}
        <UiPath>Workspace</UiPath> shortcut in the account menu returns to Home in the
        current workspace.
      </P>
      <H2 id="create">Create a workspace</H2>
      <P>
        Owners and admins can open the workspace menu and choose <UiPath>Create organization…</UiPath>.
        Enter an <UiPath>Organization name</UiPath> and choose <UiPath>Create and switch</UiPath>.
        If you already belong to multiple workspaces, you can also use{" "}
        <UiPath>Create Organization</UiPath> in{" "}
        <InlineLink href="/settings/organization">Settings → Organization</InlineLink>.
      </P>
      <P>
        To bring in teammates, follow{" "}
        <InlineLink href="/docs/cookbook/app/set-up-a-team-workspace">Set up a team workspace</InlineLink>.
        Review <InlineLink href="/docs/permissions">Permissions</InlineLink> before you choose roles.
      </P>
    </DocsArticle>
  );
}
