import type { PlatformOwnerFacts } from "./agent-ports";
import { ForbiddenError } from "./errors";
import { isActiveBan } from "./identity-policy";

/** K/1 decision 11: the stored platform role and ban of a redeemed token's
 *  user, re-read FOR SHARE in the handler's own write transaction. A
 *  demotion or ban committed after the redeem commit refuses the write with
 *  the services' existing 403 (`ForbiddenError`). Pure; no I/O. */
export function requirePlatformOwner(owner: PlatformOwnerFacts | null, userId: string, now: Date = new Date()): void {
  if (!owner || owner.id !== userId || isActiveBan(owner, now) || owner.appRole !== "app_admin") throw new ForbiddenError("Forbidden");
}
