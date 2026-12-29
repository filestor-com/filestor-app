import { IssueStorageError, type IssueDatabase, type IssueLocation, type IssueObjectTransport, type IssuePublishGuard, type IssueStore } from "./issue-store-ports";
import { R2SnapshotStore, type SnapshotSchema } from "./r2-snapshot-store";

export class R2IssueStore extends R2SnapshotStore<IssueLocation, IssueDatabase> implements IssueStore {
  constructor(transport: IssueObjectTransport, cacheDir: string, schema: SnapshotSchema, guard: IssuePublishGuard) {
    super({
      id: (location) => location.databaseId,
      get: ({ root, databaseId }, etag) => transport.getIssueDatabaseObject(root, databaseId, etag),
      put: async (location, body, condition) => {
        const upload = () => transport.putIssueDatabaseObject(location.root, location.databaseId, body, condition);
        if ("ifNoneMatch" in condition) return upload();
        const result = await guard.whilePresent(location, upload);
        if (!result) throw new IssueStorageError("ISSUE_DATABASE_STORAGE_UNAVAILABLE");
        return result;
      },
      delete: ({ root, databaseId }) => transport.deleteIssueDatabaseObject(root, databaseId),
      error: (code, missing) => new IssueStorageError(`ISSUE_DATABASE_${code}`, missing),
    }, schema, cacheDir);
  }
}
