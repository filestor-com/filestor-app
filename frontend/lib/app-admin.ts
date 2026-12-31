import { AUTH_ENABLED, isAppAdminUser, type useAppSession } from "./auth-client";

export const APP_ADMIN_PATH = "/admin";
export const ADMIN_SUPPORT_PATH = "/admin/support";
export const ADMIN_RELEASES_PATH = "/admin/agent-releases";
export const ADMIN_USERS_PATH = "/admin/users";
export const AUDIT_RETENTION_PATH = "/admin/audit-retention";

/** UI visibility only. The API checks platform authority on every request. */
export function canOpenAppAdmin({ data, isPending }: ReturnType<typeof useAppSession>): boolean {
  if (isPending || !data?.user?.id) return false;
  const session = data.session as { impersonatedBy?: string | null } | undefined;
  return isAppAdminUser(data.user as { appRole?: string }) && AUTH_ENABLED && !session?.impersonatedBy;
}
