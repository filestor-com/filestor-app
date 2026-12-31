import { isAppAdmin, type AppAdminActor } from "../security";
import { ForbiddenError } from "./errors";

export interface AdminUserCountsPort {
  countUsers(): Promise<{ total: number; withWorkspace: number }>;
}

export class AdminUserCountsService {
  constructor(private readonly users: AdminUserCountsPort, private readonly authEnabled: boolean) {}

  async read(actor: AppAdminActor) {
    if (!this.authEnabled || !isAppAdmin(actor)) throw new ForbiddenError("Forbidden");
    const { total, withWorkspace } = await this.users.countUsers();
    return { total, withWorkspace, withoutWorkspace: total - withWorkspace };
  }
}
