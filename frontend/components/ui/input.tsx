"use client";

import type { InputHTMLAttributes, Ref } from "react";
import { FieldFrame, useField, type FieldProps } from "./field";
import { controlHeight, cx, fieldClasses, type ControlSize } from "./styles";

export type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "size"> &
  FieldProps & {
    /** 32, 36 (default) or 40 px. */
    fieldSize?: ControlSize;
    ref?: Ref<HTMLInputElement>;
  };

/**
 * Text input with the shared field style. With `label` it renders its own
 * `<label>`; without one, label it at the call site (a wrapping `<label>`,
 * `aria-label` or `aria-labelledby`).
 */
export function Input({
  label,
  hint,
  error,
  containerClassName,
  fieldSize = "md",
  className,
  id,
  ref,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
  ...rest
}: InputProps) {
  const field = useField({ id, hint, error, describedBy, invalid });
  return (
    <FieldFrame
      label={label}
      hint={hint}
      error={error}
      containerClassName={containerClassName}
      controlId={field.controlId}
      hintId={field.hintId}
      errorId={field.errorId}
    >
      <input
        ref={ref}
        {...rest}
        {...field.controlProps}
        className={cx(fieldClasses, controlHeight[fieldSize], className)}
      />
    </FieldFrame>
  );
}
