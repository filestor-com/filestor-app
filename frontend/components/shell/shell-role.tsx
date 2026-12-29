"use client";

import { createContext, useContext } from "react";

/**
 * How many role changes the signed-in user has had in this workspace since
 * the shell mounted (docs/design/ui-refresh.md Appendix A, Identity). Shell
 * pages whose ViewModels keep role-scoped data in local state (the Settings
 * sections) key their subtree by it, so that state is dropped and reloaded
 * under the new role. Resolving the role on load is not a change.
 */
export const ShellRoleGenerationContext = createContext(0);

export function useShellRoleGeneration(): number {
  return useContext(ShellRoleGenerationContext);
}
