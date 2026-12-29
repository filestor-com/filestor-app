import { DocsArticle, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";
import { GuideContents } from "@/app/docs/_components/guide-contents";

export const metadata = {
  title: "Workspace overview - Filestor Docs",
};

export default function WorkspaceOverview() {
  return (
    <DocsArticle
      title="Workspace overview"
      description="A workspace brings your team, storage, notes, issues and boards together."
    >
      <P>
        Start at <InlineLink href="/home">Home</InlineLink>. The name at the top of the sidebar
        tells you which workspace is open. Choose it to switch workspaces. Each has its own
        members, storage connections and plan.
      </P>
      <H2 id="access">What you can see</H2>
      <P>
        Your role can differ between workspaces. For example, you might manage storage in one
        workspace and have viewer access to a single folder in another. If something looks
        missing, check the workspace name first, then ask an owner or admin to check your
        role and groups under <UiPath>Settings → Organization</UiPath>.
      </P>
      <GuideContents overview="/docs/workspace" />
    </DocsArticle>
  );
}
