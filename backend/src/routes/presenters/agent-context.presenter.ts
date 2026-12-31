import type { ContextEntry, ContextList, ContextStorage } from "@filestor/shared/contracts";
import type { ContextBinding, SavedInstruction } from "../../services/agent-context.service";

export function toContextEntry({ id, revision, type, priority, instruction }: SavedInstruction): ContextEntry {
  return { id, revision, type, priority, instruction };
}

export function toContextList({ owner, items, attached }: { owner: ContextBinding; attached: boolean; items: SavedInstruction[] }): ContextList {
  return { attached, userId: owner.userId, organizationId: owner.organizationId, items: items.map(toContextEntry) };
}

export function toContextStorage({ owner, storage, canManage }: {
  owner: ContextBinding; storage: { databaseId: string; rootId: string } | null; canManage: boolean;
}): ContextStorage {
  return {
    userId: owner.userId, organizationId: owner.organizationId, canManage,
    storage: storage && { databaseId: storage.databaseId, rootId: storage.rootId },
  };
}
