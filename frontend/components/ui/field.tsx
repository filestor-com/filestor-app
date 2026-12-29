"use client";

import { useId, type ReactNode } from "react";
import { cx, errorClasses, hintClasses, labelClasses } from "./styles";

/** Label, hint and error shared by `Input` and `Select`. */
export interface FieldProps {
  /** Visible label, rendered as a `<label>` tied to the control. */
  label?: ReactNode;
  /** Help text below the control, announced as its description. */
  hint?: ReactNode;
  /** Error below the control; also marks it `aria-invalid`. */
  error?: ReactNode;
  /** Classes for the wrapper that holds label, control, hint and error. */
  containerClassName?: string;
}

/** Ids and ARIA wiring for one field. */
export function useField(
  { id, hint, error, describedBy, invalid }: {
    id?: string;
    hint?: ReactNode;
    error?: ReactNode;
    describedBy?: string;
    invalid?: boolean | "true" | "false" | "grammar" | "spelling";
  },
) {
  const autoId = useId();
  const controlId = id ?? autoId;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  return {
    controlId,
    hintId,
    errorId,
    controlProps: {
      id: controlId,
      "aria-describedby": cx(describedBy, hintId, errorId) || undefined,
      "aria-invalid": error ? true : invalid,
    },
  };
}

export function FieldFrame({
  label,
  hint,
  error,
  containerClassName,
  controlId,
  hintId,
  errorId,
  children,
}: FieldProps & {
  controlId: string;
  hintId?: string;
  errorId?: string;
  children: ReactNode;
}) {
  if (!label && !hint && !error && !containerClassName) return <>{children}</>;
  return (
    <div className={containerClassName}>
      {label && (
        <label htmlFor={controlId} className={labelClasses}>
          {label}
        </label>
      )}
      {children}
      {hint && (
        <span id={hintId} className={hintClasses}>
          {hint}
        </span>
      )}
      {error && (
        <span id={errorId} className={errorClasses}>
          {error}
        </span>
      )}
    </div>
  );
}
