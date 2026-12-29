import type { BoardAuditWriter, BoardReadMode, BoardReadScope, BoardWriteRepository } from "./board-ports";
import type { BoardJobRepository } from "./board-job-ports";
import type { BoardReceiptTransaction } from "./board-receipts";
import type { IssuePrefixRepository } from "./issue-prefix-ports";

export interface IssueDatabaseRecord {
  pairedBoardId: string | null;
  organizationId: string;
  id: string;
  rootId: string;
  key: string;
  name: string;
  readMode: BoardReadMode;
  settingsRev: bigint;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface IssueCatalogReads {
  pairedDatabase(organizationId: string, boardId: string): Promise<string | null>;
  groups(organizationId: string, id: string): Promise<string[]>;
  list(organizationId: string, scope: BoardReadScope, includeArchived: boolean): Promise<IssueDatabaseRecord[]>;
  find(organizationId: string, id: string, scope: BoardReadScope): Promise<IssueDatabaseRecord | null>;
}

export interface NewIssueDatabase {
  organizationId: string;
  id: string;
  rootId: string;
  name: string;
  readMode: BoardReadMode;
  groupIds: readonly string[];
}

export type IssueSettingsChange = { pairedBoardId?: string | null } & Partial<Pick<NewIssueDatabase, "name" | "readMode" | "groupIds">>;

/** Transaction-scoped. Lock the workspace for creation or the database for changes. */
export interface IssueCatalogWrites {
  replacePair(organizationId: string, databaseId: string, boardId: string | null): Promise<boolean>;
  markDeleting(organizationId: string, id: string): Promise<void>;
  lock(organizationId: string, id: string): Promise<IssueDatabaseRecord | null>;
  update(organizationId: string, id: string, change: IssueSettingsChange & { archived?: boolean }): Promise<void>;
  count(organizationId: string): Promise<number>;
  insert(input: NewIssueDatabase): Promise<void>;
}

export interface IssueCatalogTransaction extends BoardReceiptTransaction {
  jobs: Pick<BoardJobRepository, "enqueue">;
  boards: Pick<BoardWriteRepository, "lockOrganization" | "lockBoard" | "lockRoot" | "countGroups">;
  catalog: IssueCatalogReads & IssueCatalogWrites;
  prefixes: IssuePrefixRepository;
  audit: BoardAuditWriter;
}
