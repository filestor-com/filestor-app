import type { AdminUserPage } from "@filestor/shared/contracts";
import type { AdminUserRow } from "../../services/admin-user-list.service";

export function toAdminUserPage({ rows, hasMore }: { rows: AdminUserRow[]; hasMore: boolean }): AdminUserPage {
  return {
    users: rows.map(({ name, email, workspaceCount }) => ({ name, email, workspaceCount })),
    hasMore,
  };
}
