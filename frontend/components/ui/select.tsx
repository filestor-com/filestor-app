"use client";

import type { Ref, SelectHTMLAttributes } from "react";
import { FieldFrame, useField, type FieldProps } from "./field";
import { controlHeight, cx, fieldClasses, type ControlSize } from "./styles";

export type SelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, "size"> &
  FieldProps & {
    /** 32, 36 (default) or 40 px. */
    fieldSize?: ControlSize;
    ref?: Ref<HTMLSelectElement>;
  };

/**
 * Native `<select>` with the shared field style, so the platform keeps its
 * keyboard and picker behavior. Label it with `label` or at the call site,
 * as for `Input`.
 */
export function Select({
  label,
  hint,
  error,
  containerClassName,
  fieldSize = "md",
  className,
  id,
  ref,
  children,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
  ...rest
}: SelectProps) {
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
      <select
        ref={ref}
        {...rest}
        {...field.controlProps}
        className={cx(fieldClasses, controlHeight[fieldSize], className)}
      >
        {children}
      </select>
    </FieldFrame>
  );
}
