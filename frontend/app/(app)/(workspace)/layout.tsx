import { WorkspaceShell } from "@/components/shell/workspace-shell";

/**
 * The authenticated workspace pages — Home, Explorer, Notes and Settings —
 * share one shell: the sidebar, the page in the one
 * `<main>`, and the search palette (docs/design/ui-refresh.md § 4.1). The
 * route group leaves their URLs unchanged. Login, signup, onboarding, public
 * share and published pages, password reset, invitations and the API-token
 * review and approval pages stay outside it with their own layouts.
 */
export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  return <WorkspaceShell>{children}</WorkspaceShell>;
}
