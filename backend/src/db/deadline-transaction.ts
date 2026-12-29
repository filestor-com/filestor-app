// Transactions with a TOTAL deadline (docs/design/
// publishing-custom-hostname-reconciliation.md section 6.4, decisions R22 and
// R26; Appendix A, Codex review on #246). Two bounds hold together:
//
// - Server side: before each statement the remaining budget is applied as
//   SET LOCAL lock_timeout, statement_timeout and
//   idle_in_transaction_session_timeout, so the server ends a stuck statement
//   and, if the client goes silent mid-transaction, terminates that session
//   and rolls back (releasing transaction-scoped advisory locks).
// - Client side: one timer covers the pool checkout, every statement and the
//   COMMIT or ROLLBACK, until the transaction settles. On expiry the
//   connection is destroyed, never returned to the pool. The timer and the
//   deadline's budget are both monotonic (MED-592): a wall-clock step moves
//   neither.
//
// PostgreSQL 17's transaction_timeout is deliberately not used: it would also
// terminate healthy pooled sessions.
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import type * as schema from "./schema";
import type { DbExecutor } from "./executor";
import {
  CustomDomainBusyError,
  CustomDomainOutcomeUnknownError,
  type TransactionDeadline,
} from "../utils/custom-hostname-lifecycle";

/** Arms the next statement with the remaining budget (at least 1 ms), or
 *  raises CustomDomainBusyError when none remains. */
export type ArmStatement = () => Promise<void>;

type Phase = "checkout" | "body" | "commit" | "rollback" | "done";

const ignoreClientError = (): void => {};

/** Server-side idle-in-transaction backstop beyond the remaining budget. */
export const IDLE_BACKSTOP_GRACE_MS = 250;

/** Closes the client side at once (a stalled socket included) and removes
 *  the client from its pool. The server sees the disconnect and rolls back;
 *  a server already blocked in a statement ends it by its armed timeout. */
export function destroyClient(client: PoolClient): void {
  try { (client as unknown as { connection?: { stream?: { destroy(): void } } }).connection?.stream?.destroy(); } catch { /* already closed */ }
  try { client.release(true); } catch { /* already released */ }
}

/**
 * Runs `fn` in one transaction whose checkout, statements, awaited work and
 * COMMIT/ROLLBACK all end by `deadline`.
 *
 * Outcomes when the total deadline passes:
 * - during checkout: CustomDomainBusyError("checkout"); a connection that
 *   arrives later is released straight back without running anything;
 * - during the body: the connection is destroyed (nothing committed) and the
 *   result is CustomDomainBusyError("deadline");
 * - during ROLLBACK: the connection is destroyed and the body's own error is
 *   kept (nothing committed either way);
 * - during COMMIT: the connection is destroyed, but the server may already
 *   have committed, so the result is CustomDomainOutcomeUnknownError, never
 *   a "definitely not applied" busy error.
 *
 * Errors: SQLSTATE 55P03 and 57014 and an exhausted budget become
 * CustomDomainBusyError; every other error propagates unchanged. A strict
 * (attested) database exposes no raw pool, so it answers
 * CustomDomainBusyError("unavailable").
 */
export function runWithinDeadline<T>(
  db: NodePgDatabase<typeof schema>,
  deadline: TransactionDeadline,
  fn: (tx: DbExecutor, arm: ArmStatement) => Promise<T>,
): Promise<T> {
  const pool = (db as unknown as { $client?: unknown }).$client;
  if (!(pool instanceof Pool)) return Promise.reject(new CustomDomainBusyError("unavailable"));
  const budget = deadline.remaining();
  if (budget <= 0) return Promise.reject(new CustomDomainBusyError("deadline"));

  return new Promise<T>((resolve, reject) => {
    const state: { phase: Phase; client: PoolClient | null; bodyError: unknown } = { phase: "checkout", client: null, bodyError: undefined };
    const phase = (): Phase => state.phase;
    const settle = (outcome: () => void, release: "keep" | "destroy" | "none") => {
      state.phase = "done";
      clearTimeout(timer);
      if (state.client && release === "keep") {
        state.client.removeListener("error", ignoreClientError);
        state.client.release();
      }
      if (state.client && release === "destroy") destroyClient(state.client);
      outcome();
    };

    const timer = setTimeout(() => {
      const at = phase();
      if (at === "done") return;
      if (at === "checkout") settle(() => reject(new CustomDomainBusyError("checkout")), "none");
      else if (at === "commit") settle(() => reject(new CustomDomainOutcomeUnknownError()), "destroy");
      else if (at === "rollback") settle(() => reject(translateBusy(state.bodyError)), "destroy");
      else settle(() => reject(new CustomDomainBusyError("deadline")), "destroy");
    }, budget);

    pool.connect().then(async (client) => {
      if (phase() === "done") { client.release(); return; }
      state.client = client;
      state.phase = "body";
      // A checked-out client has no pool error listener: a server-side
      // termination (the idle-in-transaction backstop) or a destroyed socket
      // must not surface as an unhandled 'error' event.
      client.on("error", ignoreClientError);
      const arm: ArmStatement = async () => {
        const remaining = Math.floor(deadline.remaining());
        if (remaining <= 0 || phase() !== "body") throw new CustomDomainBusyError("deadline");
        const ms = String(Math.max(1, remaining));
        // The idle backstop gets a short grace so the client-side clock
        // normally settles first; it only matters when the client is gone.
        const idle = String(Math.max(1, remaining) + IDLE_BACKSTOP_GRACE_MS);
        await client.query(
          "select set_config('lock_timeout', $1, true), set_config('statement_timeout', $1, true), set_config('idle_in_transaction_session_timeout', $2, true)",
          [ms, idle],
        );
      };
      try {
        await client.query("BEGIN");
        const value = await fn(drizzle(client) as unknown as DbExecutor, arm);
        if (phase() !== "body") return;
        state.phase = "commit";
        await client.query("COMMIT");
        if (phase() !== "commit") return;
        settle(() => resolve(value), "keep");
      } catch (error) {
        const at = phase();
        if (at === "done") return;
        if (at === "commit") {
          // A COMMIT that answered with an error did not commit.
          settle(() => reject(translateBusy(error)), "destroy");
          return;
        }
        state.bodyError = error;
        state.phase = "rollback";
        let clean = true;
        try { await client.query("ROLLBACK"); } catch { clean = false; }
        if (phase() !== "rollback") return;
        settle(() => reject(translateBusy(error)), clean ? "keep" : "destroy");
      }
    }, (error: unknown) => {
      if (phase() === "done") return;
      settle(() => reject(error), "none");
    });
  });
}

/** 55P03/57014 anywhere in the cause chain (Drizzle wraps driver errors). */
export function translateBusy(error: unknown): unknown {
  if (error instanceof CustomDomainBusyError || error instanceof CustomDomainOutcomeUnknownError) return error;
  let current = error;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const code = (current as { code?: unknown }).code;
    if (code === "55P03") return new CustomDomainBusyError("lock");
    if (code === "57014") return new CustomDomainBusyError("statement");
    // idle_in_transaction_session_timeout ended the session: nothing committed.
    if (code === "25P03") return new CustomDomainBusyError("deadline");
    current = (current as { cause?: unknown }).cause;
  }
  return error;
}
