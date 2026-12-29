/** Repository integrity failure. Do not include untrusted record contents. */
export class IssueFileTamperedError extends Error {
  constructor() {
    super("ISSUE_DATABASE_STORAGE_CORRUPT");
    this.name = "IssueFileTamperedError";
  }
}
