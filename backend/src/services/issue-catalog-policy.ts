import { BOARD_NAME_MAX, BOARD_READ_MODES } from "@filestor/shared/boards";
import type { IssueDatabaseRecord, IssueSettingsChange } from "./issue-catalog-ports";
import { IssueError } from "./issue-errors";

export function settings(change: IssueSettingsChange): IssueSettingsChange {
  const name = change.name?.trim();
  const { readMode, groupIds, pairedBoardId } = change;
  if ((name !== undefined && (!name || name.length > BOARD_NAME_MAX)) ||
      (readMode !== undefined && !BOARD_READ_MODES.includes(readMode)) ||
      (groupIds && (groupIds.length > 100 || groupIds.some((id) => !id || id.length > 128))) ||
      (pairedBoardId === undefined && name === undefined && readMode === undefined && groupIds === undefined)) {
    throw new IssueError("ISSUE_DATABASE_INVALID_INPUT");
  }
  return {
    ...(pairedBoardId === undefined ? {} : { pairedBoardId }),
    ...(name === undefined ? {} : { name }),
    ...(readMode === undefined ? {} : { readMode }),
    ...(groupIds === undefined ? {} : { groupIds: [...new Set(groupIds)].sort() }),
  };
}

export function revision(value: string): bigint {
  if (!/^[1-9]\d{0,18}$/.test(value)) throw new IssueError("ISSUE_DATABASE_INVALID_INPUT");
  return BigInt(value);
}

export function checkRevision(database: IssueDatabaseRecord, expected: bigint) {
  if (database.settingsRev !== expected) {
    throw new IssueError("ISSUE_DATABASE_SETTINGS_CONFLICT", { settingsRev: database.settingsRev.toString() });
  }
}

/** A billing exemption applies only when the whole patch preserves or narrows access. */
export function accessChanges(database: IssueDatabaseRecord, groups: string[], change: IssueSettingsChange, blocked: boolean) {
  const rename = change.name !== undefined && change.name !== database.name;
  const opens = change.readMode === "open" && database.readMode === "restricted";
  const adds = change.groupIds?.some((id) => !groups.includes(id)) ?? false;
  if (blocked && (rename || opens || adds)) throw new IssueError("ISSUE_DATABASE_BILLING_BLOCKED");
  const removes = change.groupIds !== undefined && groups.some((id) => !change.groupIds!.includes(id));
  return adds || removes || (change.readMode !== undefined && change.readMode !== database.readMode);
}
