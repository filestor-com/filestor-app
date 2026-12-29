export const issueDirectoryHref = (root: string, archived = false) =>
  `/issues?root=${encodeURIComponent(root)}${archived ? "&archived=1" : ""}`;
export const issueHref = (db: string, ticket?: string) =>
  "/issues/" + encodeURIComponent(db) + (ticket ? "/" + encodeURIComponent(ticket) : "");
