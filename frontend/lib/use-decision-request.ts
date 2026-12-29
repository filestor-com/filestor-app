import { useCallback, useEffect, useRef, useState } from "react";

/**
 * A question a ViewModel's workflow must ask the user before it can go on
 * (docs/design/ui-refresh.md § 3.5). The ViewModel decides *whether* and
 * *what* to ask and owns what happens with the answer; the View only renders
 * the request (`DecisionDialog`) and reports the answer back.
 */
export interface ConfirmRequest {
  kind: "confirm";
  title: string;
  message: string;
  confirmLabel: string;
  /** Destructive: the confirm button is `danger` and Cancel gets focus. */
  danger?: boolean;
}

export interface PromptRequest {
  kind: "prompt";
  title: string;
  /** The field's visible label (and accessible name). */
  label: string;
  message?: string;
  initialValue: string;
  submitLabel: string;
  /** Shown when the field is left blank (it always must be filled). */
  requiredMessage?: string;
}

export type DecisionRequest = ConfirmRequest | PromptRequest;

/** The request on screen, with the id its answer must quote. */
export type PendingDecision = DecisionRequest & { id: number };

/** `true`/`false` for a confirm, the entered text or `null` (canceled) for a prompt. */
export type DecisionAnswer = boolean | string | null;

interface Queued {
  decision: PendingDecision;
  resolve: (answer: DecisionAnswer) => void;
}

const canceled = (decision: DecisionRequest): DecisionAnswer => (decision.kind === "confirm" ? false : null);

/**
 * Promise-based questions for a ViewModel. `confirm()` / `prompt()` resolve
 * once the View answers; requests that overlap wait their turn (first in,
 * first shown), an answer quoting a stale id is ignored, and every request
 * still open when the ViewModel unmounts resolves as canceled — so a
 * workflow never continues on a question nobody can see.
 */
export function useDecisionRequest() {
  const queue = useRef<Queued[]>([]);
  const nextId = useRef(1);
  const [decision, setDecision] = useState<PendingDecision | null>(null);

  const ask = useCallback((request: DecisionRequest) => new Promise<DecisionAnswer>((resolve) => {
    const item: Queued = { decision: { ...request, id: nextId.current++ }, resolve };
    queue.current.push(item);
    if (queue.current.length === 1) setDecision(item.decision);
  }), []);

  const confirm = useCallback(
    async (request: Omit<ConfirmRequest, "kind">) => (await ask({ kind: "confirm", ...request })) === true,
    [ask],
  );

  const prompt = useCallback(async (request: Omit<PromptRequest, "kind">) => {
    const answer = await ask({ kind: "prompt", ...request });
    return typeof answer === "string" ? answer : null;
  }, [ask]);

  const answer = useCallback((id: number, value: DecisionAnswer) => {
    const head = queue.current[0];
    if (!head || head.decision.id !== id) return;
    queue.current.shift();
    setDecision(queue.current[0]?.decision ?? null);
    head.resolve(value);
  }, []);

  useEffect(() => () => {
    const open = queue.current;
    queue.current = [];
    for (const item of open) item.resolve(canceled(item.decision));
  }, []);

  return { decision, confirm, prompt, answer };
}

/** The error a ViewModel reports for its View to show (an `ErrorBanner`). */
export function useErrorNotice() {
  const [error, setError] = useState<string | null>(null);
  const dismissError = useCallback(() => setError(null), []);
  return { error, setError, dismissError };
}
