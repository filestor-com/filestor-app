// Idempotent Board mutations (docs/design/board-m1-domain.md § Patch,
// ordering and retry rules). The receipt is acquired, the change applied and
// the result IDs recorded in one transaction. A same-key, same-input replay
// never applies the mutation again: the caller re-reads the current resource
// after live authorization and readability checks.
import { createHash } from "node:crypto";
import { BoardError } from "./board-errors";
import type { BoardReceiptKey, BoardReceiptRepository, BoardReceiptResult, BoardWriteRepository } from "./board-ports";
import type { RequestContext } from "./request-context";
import type { UnitOfWork } from "./unit-of-work";

export const BOARD_RECEIPT_TTL_MS = 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Key-sorted form of a JSON value, for hashing. */
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical((value as Record<string, unknown>)[k])]));
  }
  return value;
}

export function requireRequestKey(value: string | null | undefined): string {
  if (!value || !UUID.test(value)) throw new BoardError("BOARD_IDEMPOTENCY_KEY_REQUIRED");
  return value.toLowerCase();
}

export type IdempotentOutcome<T> =
  | { replayed: false; status: number; value: T }
  | { replayed: true; result: BoardReceiptResult };

/** Runs `apply` once per (tenant, member, operation, key). On replay it
 *  returns the stored result IDs without touching anything else. */
/** The receipt hash of a validated request: operation, tenant and payload. */
export function requestHash(ctx: RequestContext, operation: string, payload: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonical({ operation, organizationId: ctx.organizationId, payload })))
    .digest("hex");
}

/**
 * Looks for a completed, unexpired receipt for this exact request without
 * taking it: lets a use case whose input depends on external state (a source
 * note) replay a lost response before re-reading that state. The same key
 * with a different request is refused; a miss returns null and the caller
 * proceeds through `runIdempotent`, which still decides atomically.
 */
/** What a receipted operation's transaction needs: a board's file
 *  transaction or a catalog one (S1l-3b). */
export interface BoardReceiptTransaction {
  receipts: BoardReceiptRepository;
  boards: Pick<BoardWriteRepository, "lockOrganization">;
}

export async function peekIdempotent<Tx extends BoardReceiptTransaction>(uow: UnitOfWork<Tx>, ctx: RequestContext, operation: string, requestKey: string, payload: unknown): Promise<BoardReceiptResult | null> {
  const inputHash = requestHash(ctx, operation, payload);
  return uow.run(async (tx) => {
    const actorMemberId = await tx.receipts.findMemberId(ctx.organizationId, ctx.user.id);
    if (!actorMemberId) throw new BoardError("BOARD_FORBIDDEN");
    const found = await tx.receipts.peek({ organizationId: ctx.organizationId, actorMemberId, operation, requestKey });
    if (!found || found.expired || Object.keys(found.result.ids ?? {}).length === 0) return null;
    if (found.inputHash !== inputHash) throw new BoardError("IDEMPOTENCY_KEY_REUSED");
    return found.result;
  });
}

/** A use case whose transaction carries more than the board ports (an
 *  integration's records) passes its own unit of work over that wider
 *  transaction. */
export async function runIdempotent<T, Tx extends BoardReceiptTransaction>(
  uow: UnitOfWork<Tx>,
  ctx: RequestContext,
  operation: string,
  requestKey: string,
  payload: unknown,
  now: () => Date,
  apply: (tx: Tx) => Promise<{ status: number; ids: Record<string, string>; value: T }>,
  options: { lockOrganization?: boolean; authorize?: (tx: Tx) => Promise<void> } = {},
): Promise<IdempotentOutcome<T>> {
  const inputHash = requestHash(ctx, operation, payload);
  return uow.run(async (tx) => {
    // Lock order (docs/design/board-m1-domain.md): the actor's principal
    // lock, then the workspace row, before anything else this transaction
    // touches, including the receipt and activity rows whose foreign keys
    // share-lock the member and user rows. Deletion locks users first too.
    await tx.receipts.lockActor(ctx.user.id);
    if (options.lockOrganization) await tx.boards.lockOrganization(ctx.organizationId);
    // Catalog operations may require live authority on both create and replay.
    await options.authorize?.(tx);
    const actorMemberId = await tx.receipts.findMemberId(ctx.organizationId, ctx.user.id);
    if (!actorMemberId) throw new BoardError("BOARD_FORBIDDEN");
    const key: BoardReceiptKey = { organizationId: ctx.organizationId, actorMemberId, operation, requestKey };
    const acquired = await tx.receipts.acquire(key, inputHash, new Date(now().getTime() + BOARD_RECEIPT_TTL_MS));
    if (acquired.kind === "key_reused") throw new BoardError("IDEMPOTENCY_KEY_REUSED");
    if (acquired.kind === "replay") return { replayed: true, result: acquired.result };
    const applied = await apply(tx);
    await tx.receipts.complete(key, { status: applied.status, ids: applied.ids });
    return { replayed: false, status: applied.status, value: applied.value };
  });
}
