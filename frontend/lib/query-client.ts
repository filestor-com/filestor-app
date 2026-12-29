import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { reportWorkspaceAccessError } from "./workspace-access-signal";

/**
 * The app's one query client. Every failed query and mutation is reported to
 * the workspace access signal, so a request refused for want of a workspace
 * lets the shell recover (docs/design/fix-39-no-active-workspace.md).
 */
export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({ onError: reportWorkspaceAccessError }),
    mutationCache: new MutationCache({ onError: reportWorkspaceAccessError }),
    defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
  });
}
