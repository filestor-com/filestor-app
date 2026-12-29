"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api-error";

/**
 * - `saving`: the first request is in flight.
 * - `checking`: an answer was lost; the same request is being resent.
 * - `unknown`: still no definite answer after the resends.
 * - `failed`: the server refused it.
 */
export type CommandStatus = "idle" | "saving" | "checking" | "unknown" | "failed";

/** Whether a failed request may still have been applied: no answer, or a
 *  server/proxy error without a Board error code. A coded answer is definite. */
export function isOutcomeUnknown(error: unknown): boolean {
  if (error instanceof ApiError) return error.status >= 500 && error.code === null;
  return true;
}

const RESEND_DELAYS_MS = [1_000, 2_000, 4_000];

export interface IdempotentCommand<I> {
  readonly status: CommandStatus;
  /** The definite refusal, when `status` is `failed`. */
  readonly error: unknown;
  /** True while a submission is unresolved: a second one is blocked. */
  readonly busy: boolean;
  submit(input: I): void;
  /** Resends the unresolved request with its original key. */
  checkAgain(): void;
  /** Forgets the command; late answers are ignored. */
  reset(): void;
  dismissError(): void;
}

/**
 * A create command with docs/design/board-native-ui.md's lost-response rule:
 * every submission gets one `Idempotency-Key`; an unanswered request is
 * *unknown*, not failed, and is resent with that same key (the server
 * replays a request it already applied) while further submissions are
 * blocked. Only a definite refusal reports failure.
 */
export interface IdempotentCommandOptions<I> {
  /** Runs once on a definite refusal. */
  onFailure?: (error: unknown, input: I) => void;
  resendDelaysMs?: readonly number[];
}

export function useIdempotentCommand<I, R>(
  run: (input: I, requestKey: string) => Promise<R>,
  onSuccess: (result: R, input: I) => void,
  { onFailure, resendDelaysMs = RESEND_DELAYS_MS }: IdempotentCommandOptions<I> = {},
): IdempotentCommand<I> {
  const [state, setState] = useState<{ status: CommandStatus; error: unknown }>({ status: "idle", error: null });
  const pending = useRef<{ input: I; key: string } | null>(null);
  const generation = useRef(0);
  const latest = useRef({ run, onSuccess, onFailure, resendDelaysMs });
  latest.current = { run, onSuccess, onFailure, resendDelaysMs };
  useEffect(() => () => { generation.current += 1; }, []);

  const attempt = useCallback(async (input: I, key: string, gen: number, resends: number) => {
    for (let index = resends; ; index++) {
      try {
        const result = await latest.current.run(input, key);
        if (gen !== generation.current) return;
        pending.current = null;
        setState({ status: "idle", error: null });
        latest.current.onSuccess(result, input);
        return;
      } catch (error) {
        if (gen !== generation.current) return;
        if (!isOutcomeUnknown(error)) {
          pending.current = null;
          setState({ status: "failed", error });
          latest.current.onFailure?.(error, input);
          return;
        }
        const delay = latest.current.resendDelaysMs[index];
        if (delay === undefined) {
          setState({ status: "unknown", error: null });
          return;
        }
        setState({ status: "checking", error: null });
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (gen !== generation.current) return;
      }
    }
  }, []);

  const submit = useCallback((input: I) => {
    if (pending.current) return;
    const key = crypto.randomUUID();
    pending.current = { input, key };
    setState({ status: "saving", error: null });
    void attempt(input, key, generation.current, 0);
  }, [attempt]);

  const checkAgain = useCallback(() => {
    const unresolved = pending.current;
    if (!unresolved) return;
    setState({ status: "checking", error: null });
    // One more resend now; further loss reports unknown again.
    void attempt(unresolved.input, unresolved.key, generation.current, latest.current.resendDelaysMs.length);
  }, [attempt]);

  const reset = useCallback(() => {
    generation.current += 1;
    pending.current = null;
    setState({ status: "idle", error: null });
  }, []);

  const dismissError = useCallback(() => {
    setState((current) => (current.status === "failed" ? { status: "idle", error: null } : current));
  }, []);

  const busy = state.status === "saving" || state.status === "checking" || state.status === "unknown";
  return { status: state.status, error: state.error, busy, submit, checkAgain, reset, dismissError };
}
