"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { Button } from "./button";
import { Dialog } from "./dialog";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  /** What will happen; the dialog's accessible description. */
  message: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** Destructive action: a `danger` confirm button, and Cancel takes focus. */
  danger?: boolean;
  /** While the confirmed action runs: buttons disabled, Escape ignored. */
  pending?: boolean;
  onConfirm: () => void;
  /** Cancel, Escape, or the browser closing the dialog. */
  onCancel: () => void;
}

/**
 * Replaces `window.confirm` (docs/design/ui-refresh.md § 3.5): a modal named
 * by its title and described by its message. Focus starts on the safest
 * action — Cancel for a destructive confirm — and returns to the invoker on
 * close; Escape cancels without reaching page shortcuts. Each opening
 * reports exactly one answer.
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel = "Cancel",
  danger = false,
  pending = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const messageId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const settled = useAnswerOnce(open && !pending);

  return (
    <Dialog
      open={open}
      onClose={() => settled(onCancel)}
      title={title}
      describedBy={messageId}
      initialFocusRef={danger ? cancelRef : confirmRef}
      closeDisabled={pending}
      restoreFocus
      containKeys
    >
      <div className="space-y-4">
        <p id={messageId} className="text-sm text-text-secondary [overflow-wrap:anywhere]">{message}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button ref={cancelRef} variant="secondary" disabled={pending} onClick={() => settled(onCancel)}>
            {cancelLabel}
          </Button>
          <Button
            ref={confirmRef}
            variant={danger ? "danger" : "primary"}
            disabled={pending}
            onClick={() => settled(onConfirm)}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/**
 * Guards a dialog's answer: the first of confirm / cancel / close while it
 * is `answerable` wins, so the close event that follows a click never
 * reports a second, contradicting answer. It re-arms each time the dialog
 * becomes answerable again (reopened, or its pending action finished).
 */
export function useAnswerOnce(answerable: boolean) {
  const answered = useRef(false);
  useEffect(() => {
    if (answerable) answered.current = false;
  }, [answerable]);
  return (respond: () => void) => {
    if (!answerable || answered.current) return;
    answered.current = true;
    respond();
  };
}
