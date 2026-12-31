import { DocsArticle, GuideList, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = {
  title: "Getting started - Filestor Docs",
};

export default function GettingStartedGuide() {
  return (
    <DocsArticle
      title="Getting started"
      description="Create an account, sign in, accept invitations, and find the main Filestor workspace areas."
    >
      <H2 id="what-filestor-does">What Filestor does</H2>
      <P>
        Filestor is a web workspace for browsing, previewing, searching, sharing, and publishing
        files from storage you control. After you sign in, Filestor opens{" "}
        <InlineLink href="/home">Home</InlineLink>, where most day-to-day work starts.
      </P>

      <H2 id="first-session">First session</H2>
      <GuideList>
        <li>New users can create an account from <InlineLink href="/signup">Sign Up</InlineLink>.</li>
        <li>Returning users can open <InlineLink href="/login">Log In</InlineLink>.</li>
        <li>
          If your workspace uses invitations, accept the invite from your email and Filestor will
          place you in the right workspace.
        </li>
      </GuideList>

      <H2 id="main-areas">Main areas</H2>
      <GuideList>
        <li>
          <InlineLink href="/home">Home</InlineLink> picks up where you left off: the notes, files
          and folders you opened recently in this browser, quick ways to create a note or board or
          upload files, your storage volumes, and, for owners and admins, recent activity.
        </li>
        <li>
          <InlineLink href="/explorer">Explorer</InlineLink> is the file manager: pick a volume or
          folder under <UiPath>Files</UiPath> in the sidebar to open it. Manage download links under{" "}
          <InlineLink href="/explorer/public-links">Files → public links</InlineLink>.
        </li>
        <li>
          <InlineLink href="/notes">Notes</InlineLink> is for Markdown writing and publishing: your
          vaults are under <UiPath>Notes</UiPath> in the sidebar. Manage pages under{" "}
          <InlineLink href="/notes/published-pages">Notes → published pages</InlineLink>.
        </li>
        <li>
          <InlineLink href="/issues">Issues</InlineLink> tracks tickets and sub-issues in databases.
          Use <InlineLink href="/board">Boards</InlineLink> to organize work in columns. You can{" "}
          <InlineLink href="/docs/issues">start with a ticket</InlineLink> and link it to board work later.
        </li>
        <li>
          Open the account menu at the top right to choose a{" "}
          <InlineLink href="/docs/settings">Settings section</InlineLink>. You see only the
          sections your role can use.
        </li>
        <li>
          Use <UiPath>Search</UiPath> at the top of the main pane or press Ctrl+K (⌘K on a Mac) to search
          the workspace. Choose the workspace name in the sidebar to switch workspaces.
          Owners and admins can choose <UiPath>Invite members</UiPath> in the sidebar.
        </li>
      </GuideList>

      <H2 id="settings">Settings</H2>
      <GuideList>
        <li><InlineLink href="/settings/account">Account</InlineLink> manages your profile and personal security.</li>
        <li><InlineLink href="/settings/api-tokens">API Tokens</InlineLink> manages access for AI agents and scripts.</li>
        <li><InlineLink href="/settings/organization">Organization</InlineLink> manages members and permissions.</li>
        <li><InlineLink href="/settings/storage">Storage</InlineLink> is where admins connect roots and agents.</li>
        <li><InlineLink href="/settings/publishing">Publishing</InlineLink> holds your publishing handle, site template and custom domain.</li>
        <li><InlineLink href="/settings/integrations">Integrations</InlineLink> connects GitHub accounts and repositories to the workspace.</li>
        <li><InlineLink href="/settings/billing">Billing</InlineLink> manages plan state and transactions, and stays open while a subscription needs attention.</li>
        <li><InlineLink href="/settings/audit-log">Audit log</InlineLink> lists workspace activity for owners and admins.</li>
      </GuideList>
    </DocsArticle>
  );
}
