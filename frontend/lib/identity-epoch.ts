/**
 * The signed-in identity's generation (docs/design/ui-refresh.md Appendix A,
 * Identity). The workspace shell advances it when the signed-in user or the
 * active workspace changes, before the next identity's pages render. A
 * workflow that started under one identity captures the epoch and checks it
 * before every further request or cache write, so a note save, an attachment
 * copy or upload, a paste or a graph refresh that is still running never acts
 * for — or writes its results into the caches of — the next identity.
 *
 * Pure module state: no React, no data access.
 */

let epoch = 0;

/** The current identity generation. */
export function identityEpoch(): number {
  return epoch;
}

/** Starts a new generation; every captured earlier epoch becomes stale. */
export function advanceIdentityEpoch(): number {
  epoch += 1;
  return epoch;
}

/** Whether `captured` still belongs to the signed-in identity. */
export function isCurrentIdentityEpoch(captured: number): boolean {
  return captured === epoch;
}

/** The identity a workflow started under (Appendix A, Identity). Check
 *  `current()` after every await, before any further request and before any
 *  write to a shared store, the query cache, storage or the page (closing a
 *  dialog, opening a tab): once another user or workspace has signed in, the
 *  workflow stops there. */
export interface IdentityTicket {
  readonly epoch: number;
  current(): boolean;
}

/** Captures the current identity for one workflow. */
export function identityTicket(): IdentityTicket {
  const captured = epoch;
  return { epoch: captured, current: () => captured === epoch };
}

/** The role generation, advanced on a role change for the same user and
 *  workspace (and implied by every identity change). */
let roleEpoch = 0;

/** Starts a new role generation: data fetched under the previous role is
 *  stale for the shared caches. */
export function advanceRoleEpoch(): number {
  roleEpoch += 1;
  return roleEpoch;
}

/** For a result written into a shared query cache (e.g. the notes graph,
 *  whose contents depend on what the role may see): stale after an identity
 *  change or a role change, so a refresh started under one role never
 *  repopulates the cache another role reads. */
export function cacheWriteTicket(): IdentityTicket {
  const capturedIdentity = epoch;
  const capturedRole = roleEpoch;
  return { epoch: capturedIdentity, current: () => capturedIdentity === epoch && capturedRole === roleEpoch };
}

/** Thrown by a guarded workflow step that would run for a replaced identity. */
export class IdentityChangedError extends Error {
  constructor() {
    super("The signed-in account or workspace changed.");
    this.name = "IdentityChangedError";
  }
}
