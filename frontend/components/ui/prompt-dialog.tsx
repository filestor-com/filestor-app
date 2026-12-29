"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "./button";
import { useAnswerOnce } from "./confirm-dialog";
import { Dialog } from "./dialog";
import { Input } from "./input";

export interface PromptDialogProps {
  open: boolean;
  title: string;
  /** The field's visible label and accessible name, e.g. "New note name". */
  label: string;
  /** Optional context above the field; the dialog's description. */
  message?: ReactNode;
  hintForValue?: (value: string) => ReactNode;
  /** The field's value each time the dialog opens (selected, like `prompt`). */
  defaultValue?: string;
  submitLabel: string;
  cancelLabel?: string;
  /**
   * Extra check on a non-blank value: return the message to show, or null.
   * A blank value is always refused with `requiredMessage`.
   */
  validate?: (value: string) => string | null;
  requiredMessage?: string;
  inputType?: "text" | "url";
  /** The entered value, untrimmed. */
  onSubmit: (value: string) => void;
  /** Cancel, Escape, or the browser closing the dialog. */
  onCancel: () => void;
  /** Where focus goes after closing when the invoker is gone (see `Dialog`). */
  onAfterClose?: () => void;
}

/**
 * Replaces `window.prompt` (docs/design/ui-refresh.md § 3.5): a modal form
 * whose field is focused with its value selected; Enter submits, Escape
 * cancels. Invalid input keeps the dialog open with an inline error tied to
 * the field (`aria-invalid`, `aria-describedby`), and focus stays on it.
 */
export function PromptDialog({
  open,
  title,
  label,
  message,
  hintForValue,
  defaultValue = "",
  submitLabel,
  cancelLabel = "Cancel",
  validate,
  requiredMessage = "Enter a value.",
  inputType = "text",
  onSubmit,
  onCancel,
  onAfterClose,
}: PromptDialogProps) {
  const messageId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(defaultValue);
  const [error, setError] = useState<string | null>(null);
  const settled = useAnswerOnce(open);

  // Reseed on every opening, before the dialog takes focus.
  const [seededFor, setSeededFor] = useState(false);
  if (open !== seededFor) {
    setSeededFor(open);
    if (open) {
      setValue(defaultValue);
      setError(null);
    }
  }

  useEffect(() => {
    if (open) inputRef.current?.select();
  }, [open]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const problem = value.trim() === "" ? requiredMessage : validate?.(value) ?? null;
    if (problem) {
      setError(problem);
      inputRef.current?.focus();
      return;
    }
    settled(() => onSubmit(value));
  };

  return (
    <Dialog
      open={open}
      onClose={() => settled(onCancel)}
      title={title}
      describedBy={message ? messageId : undefined}
      initialFocusRef={inputRef}
      restoreFocus
      containKeys
      onAfterClose={onAfterClose}
    >
      <form noValidate onSubmit={submit} className="space-y-4">
        {message && <p id={messageId} className="text-sm text-text-secondary [overflow-wrap:anywhere]">{message}</p>}
        <Input
          ref={inputRef}
          type={inputType}
          label={label}
          hint={hintForValue?.(value)}
          value={value}
          error={error ?? undefined}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setValue(event.target.value);
            if (error) setError(null);
          }}
          className="w-full"
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => settled(onCancel)}>{cancelLabel}</Button>
          <Button type="submit" variant="primary">{submitLabel}</Button>
        </div>
      </form>
    </Dialog>
  );
}
