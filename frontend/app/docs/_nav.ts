import { docsGroup, docsPage, numbered, type DocsNavNode } from "@/app/docs/_nav-model";
import { apiAreas } from "@/app/docs/api/_reference";
import { cookbook } from "@/app/docs/cookbook/_cookbook";

/** The docs sidebar tree, numbered as PostGrip's is (docs/design/docs-site-cookbook.md). */
export function docsNavigation(): DocsNavNode[] {
  const series = cookbook();
  return [
    docsPage("/docs", "Docs"),
    ...numbered([
      docsPage("/docs/getting-started", "Getting Started", "Create an account, sign in, accept invitations, and find the main app areas."),
      docsGroup("user-guide", "User Guide", [
        docsGroup("user-guide-workspace", "Workspace", [
          docsPage("/docs/workspace", "Overview", "Find your way around a workspace and see how membership controls access."),
          docsPage("/docs/workspaces", "Workspaces", "Join a team, create a workspace, and switch between workspaces."),
          docsPage("/docs/permissions", "Permissions", "Manage roles, groups, invitations, and folder-level access."),
        ]),
        docsGroup("user-guide-notes", "Notes", [
          docsPage("/docs/notes/overview", "Overview", "Open a vault, write a note, and decide how to share it."),
          docsPage("/docs/notes", "Notes Guide", "Write Markdown notes, create Mermaid diagrams, boards, drawings, calendars, and journals."),
          docsPage("/docs/publishing", "Publish Notes", "Publish Markdown notes, choose site styling, manage handles, and unpublish pages."),
          docsPage("/docs/custom-domains", "Custom Domains", "Point a verified domain at Filestor and diagnose DNS, CNAME, and certificate status."),
        ]),
        docsGroup("user-guide-files", "Files", [
          docsPage("/docs/files", "Overview", "Find your storage volumes and choose how to work with files."),
          docsPage("/docs/storage", "Connect Storage", "Add R2, S3, or agent-backed roots and check browser access requirements."),
          docsPage("/docs/explorer", "Browse and Manage Files", "Use Explorer to browse roots, upload, organize, preview, and inspect files."),
          docsPage("/docs/explorer/uploads", "Upload and Recover Files", "Check file limits, cancel a batch and retry only the missing files."),
          docsPage("/docs/search", "Preview, Search, and Versions", "Search indexed files, preview common file types, and restore object versions."),
          docsPage("/docs/sharing", "Share Files", "Create expiring public links, copy them, and revoke access later."),
          docsPage("/docs/explorer/storage-behavior", "File Names, Transfers and Recovery", "Compare R2, S3 and agent behavior before changing or recovering files."),
        ]),
        docsGroup("user-guide-issues", "Issues", [
          docsPage("/docs/issues/overview", "Overview", "See how tickets, sub-issues, and board work fit together."),
          docsPage("/docs/issues", "Issues and Sub-Issues", "Create an issue database, break tickets into sub-issues, and track progress through your workflow."),
          docsPage("/docs/issues/board", "Link Issues to a Board", "Pair a database with a board and see which board issues address each ticket."),
        ]),
        docsGroup("user-guide-board", "Boards", [
          docsPage("/docs/board/overview", "Overview", "Organize work on boards and follow it through to completion."),
          docsPage("/docs/board", "Boards and Issues", "Create boards, file and move issues, filter and sort, discuss work, and archive or delete boards."),
          docsPage("/docs/board/github", "GitHub on Boards", "Show pull requests on the issues whose keys they name, with their checks, and let them move the issue."),
          docsPage("/docs/board/agents", "Coding Agents", "Have Claude Code, Codex or another coding agent work your board's issues, step by step."),
        ]),
        docsGroup("user-guide-agents", "Agents", [
          docsPage("/docs/agents", "Overview", "Give AI agents personal or team instructions or connect a local folder to Filestor."),
          docsPage("/docs/agents/your-context", "Your Context", "Add, prioritize and manage instructions for your AI agents."),
          docsPage("/docs/agents/team-context", "Team Context", "Share instructions with agents in a Team workspace."),
          docsPage("/docs/agents/linux", "Install on Linux", "Download, enroll, and attach a Linux machine as a Filestor root."),
          docsPage("/docs/agents/tunnel", "Direct Downloads via Tunnel", "Set up the Cloudflare Tunnel every Filestor agent needs, so file downloads skip the Filestor backend."),
        ]),
        docsGroup("user-guide-settings", "Settings", [
          docsPage("/docs/settings", "Overview", "Find your way around the account menu and see which settings your role can open."),
          docsPage("/docs/settings/workspace", "Workspace", "Return to Home, reopen recent items, and start new work."),
          docsPage("/docs/settings/account", "Account", "Manage your profile and secure your sign-in."),
          docsPage("/docs/settings/api-tokens", "API Tokens", "Give agents and scripts access, review requests, and revoke tokens."),
          docsPage("/docs/settings/organization", "Organization", "Manage the workspace name, team, invitations, and groups."),
          docsPage("/docs/settings/storage", "Storage", "Check connected storage, add a volume, or disconnect a root."),
          docsPage("/docs/settings/publishing", "Publishing", "Set your publishing handle, custom domain, and site template."),
          docsPage("/docs/settings/integrations", "Integrations", "Connect GitHub and review which repositories Filestor can read."),
          docsPage("/docs/billing", "Billing", "Review your plan, payments, transactions, and cancellation options."),
          docsPage("/docs/settings/audit-log", "Audit Log", "Filter workspace events and check who changed a file, role, or setting."),
          docsPage("/docs/settings/theme", "Theme", "Choose how Filestor looks in this browser."),
          docsPage("/docs/settings/support", "Support", "Submit a ticket, check replies and track a guest request."),
          docsPage("/docs/settings/log-out", "Log Out", "End your browser session and check what stays active."),
        ]),
      ], "Run a workspace, publish notes, manage files, track work in Issues and Boards, set up Filestor agents, and manage settings."),
      docsGroup("api", "API", [
        docsPage("/docs/api", "Using the API", "Authenticate with API tokens, and handle scopes, errors, idempotency keys, revisions and limits."),
        docsPage("/docs/api/cli", "Command-Line Tool", "Install the filestor CLI, configure it from the environment, and call any operation with JSON input."),
        ...apiAreas.map((area) => docsPage(`/docs/api/${area.slug}`, `${area.title} API`, area.blurb)),
      ], "Call Filestor from scripts, servers, CI and coding agents with an API token."),
      ...(series.length === 0 ? [] : [docsGroup("cookbook", "Cookbook", series.map(({ series: { slug, label }, pages }) =>
        docsGroup(`cookbook-${slug}`, label, pages.map((page) => docsPage(page.path, page.navTitle, page.description)))),
      "Task-by-task recipes: one job per page, from the choices to make first to checking that it worked.")]),
      docsPage("/docs/troubleshooting", "Troubleshooting", "Fix common setup, storage, preview, sharing, publishing, and agent issues."),
    ]),
  ];
}
