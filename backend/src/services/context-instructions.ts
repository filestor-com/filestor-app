import { CONTEXT_LIST_BYTES, CONTEXT_TYPES, contextBytes, type ContextSource } from "@filestor/shared/contracts";
import type { ContextCatalog, ContextLocation } from "./context-storage";
import type { SavedInstruction } from "./agent-context.service";
import { ContextError, ForbiddenError } from "./errors";
import { hasPermission } from "../permissions";

export function ordered<T extends SavedInstruction>(entries: T[]) {
  // Snapshot order is original creation order, including legacy rows ordered by ID for ties.
  return entries.slice().sort((a, b) => CONTEXT_TYPES.indexOf(a.type) - CONTEXT_TYPES.indexOf(b.type) || a.priority - b.priority);
}

export function checkSize(source: ContextSource, before: number, items: SavedInstruction[]) {
  const size = contextBytes(items, source);
  if (size > CONTEXT_LIST_BYTES && size >= before) {
    throw new ContextError("CONTEXT_TOO_LARGE", "Shorten the instructions in this list.", 422);
  }
}

export async function teamLocation(catalog: ContextCatalog, org: string): Promise<ContextLocation> {
  const team = catalog.team;
  const root = team && await catalog.loadRoot(team.rootId);
  if (!root || root.provider !== "r2" || root.readMode !== "open") throw new ForbiddenError();
  return { root, databaseId: team.databaseId, teamOrganizationId: org };
}

export async function personalLocation(catalog: ContextCatalog, databaseId: string, rootId: string) {
  const root = await catalog.loadRoot(rootId);
  if (!root || root.provider !== "r2" || (root.readMode !== "open" &&
    !hasPermission(catalog.role, { files: ["write"] }) && !await catalog.hasGrant(rootId))) throw new ForbiddenError();
  return { root, databaseId };
}
