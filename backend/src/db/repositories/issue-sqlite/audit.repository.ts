import type { Database } from "bun:sqlite";
import type { BoardRecordSigner } from "../../../services/board-store-ports";
import type { IssueAuditOutbox, IssueAuditRecord } from "../../../services/issue-audit-ports";
import { IssueFileTamperedError } from "./tampered";
import type { IssueDatabase } from "../../../services/issue-store-ports";

export class SqliteIssueAudit implements IssueAuditOutbox {
  private readonly db: Database;

  constructor(
    handle: IssueDatabase,
    private readonly scope: { organizationId: string; databaseId: string },
    private readonly signer: BoardRecordSigner,
  ) {
    this.db = handle as unknown as Database;
  }

  private parts(id: string, payload: string) {
    return ["issue-audit", this.scope.organizationId, this.scope.databaseId, id, payload];
  }

  async insert(event: IssueAuditRecord) {
    if (event.organizationId !== this.scope.organizationId) throw new Error("Wrong audit workspace");
    const payload = JSON.stringify(event);
    this.db.run("INSERT INTO issue_audit VALUES (?, ?, ?)", [event.id, payload, this.signer.sign(this.parts(event.id, payload))]);
  }

  page(after: string, limit: number): IssueAuditRecord[] {
    const version = this.db.query("PRAGMA user_version").get() as { user_version: bigint };
    if (version.user_version === 1n) return [];
    const rows = this.db.query("SELECT * FROM issue_audit WHERE event_id > ? ORDER BY event_id LIMIT ?").all(after, limit) as
      Array<{ event_id: string; payload: string; signature: string }>;
    return rows.map(({ event_id, payload, signature }) => {
      if (!signature || !this.signer.verify(this.parts(event_id, payload), signature)) {
        throw new IssueFileTamperedError();
      }
      const event = JSON.parse(payload);
      return { ...event, createdAt: new Date(event.createdAt) };
    });
  }

  prune(ids: readonly string[]) {
    for (const id of ids) this.db.run("DELETE FROM issue_audit WHERE event_id = ?", [id]);
  }
}
