import { DocsArticle, GuideList, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Workspace - Filestor Docs",
};

export default function WorkspaceShortcutGuide() {
  return (
    <DocsArticle
      title="Workspace"
      description="Use the account menu to return to Home and pick up where you left off."
    >
      <P>
        Select your avatar at the top right and choose <UiPath>Workspace</UiPath>.
        This opens <InlineLink href="/home">Home</InlineLink> in your current workspace.
        To <InlineLink href="/docs/workspaces#switch">switch workspaces</InlineLink>, choose
        the workspace name in the sidebar.
      </P>
      <H2 id="home">Find your work on Home</H2>
      <GuideList>
        <li>
          <UiPath>Jump back in</UiPath> lists notes, files and folders you opened recently in
          this browser. If an item is unavailable, use <UiPath>Check again</UiPath> to retry.
        </li>
        <li>
          Under <UiPath>Create</UiPath>, editors, admins and owners can start a{" "}
          <UiPath>New note</UiPath> or <UiPath>New Kanban note</UiPath>, or choose <UiPath>Upload</UiPath>.
          These actions need a connected volume.
        </li>
        <li><UiPath>Storage</UiPath> lists the volumes you can open.</li>
        <li>
          Owners and admins can check <UiPath>Recent activity</UiPath>. For more detail,{" "}
          <InlineLink href="/docs/settings/audit-log">open the audit log</InlineLink>.
        </li>
      </GuideList>
    </DocsArticle>
  );
}
