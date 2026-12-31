import type { AdminUserFilter } from "@filestor/shared/contracts";
import { isAppAdmin, type AppAdminActor } from "../security";
import { ForbiddenError } from "./errors";

const PAGE_SIZE = 25;

export type AdminUserRow = { name: string; email: string; workspaceCount: number };
export type AdminUserQuery = { filter: AdminUserFilter; offset: number; limit: number };

export interface AdminUserListPort {
  listUsers(query: AdminUserQuery): Promise<AdminUserRow[]>;
}

export class AdminUserListService {
  constructor(private readonly users: AdminUserListPort, private readonly authEnabled: boolean) {}

  async list(actor: AppAdminActor, filter: AdminUserFilter, page: number) {
    if (!this.authEnabled || !isAppAdmin(actor)) throw new ForbiddenError("Forbidden");
    const rows = await this.users.listUsers({ filter, offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE + 1 });
    return { rows: rows.slice(0, PAGE_SIZE), hasMore: rows.length > PAGE_SIZE };
  }
}
