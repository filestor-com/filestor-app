import type { IssueDatabase } from "@filestor/shared/issues";
import type { ReadableIssueDatabase } from "../../services/issue-catalog.service";

export function toIssueDatabase({ database, groupIds, capabilities, showPair }: ReadableIssueDatabase): IssueDatabase {
  return {
    ...(showPair ? { pairedBoardId: database.pairedBoardId } : {}),
    id: database.id, key: database.key, name: database.name, rootId: database.rootId,
    readMode: database.readMode, settingsRev: database.settingsRev.toString(),
    archivedAt: database.archivedAt?.toISOString() ?? null,
    createdAt: database.createdAt.toISOString(), updatedAt: database.updatedAt.toISOString(),
    capabilities: { ...capabilities },
    ...(groupIds === null ? {} : { groupIds: [...groupIds] }),
  };
}
