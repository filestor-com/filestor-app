"use client";

import { useId, type ButtonHTMLAttributes, type ReactNode, type Ref } from "react";
import { cx, focusRing, hintClasses } from "./styles";

type SwitchLabelling =
  | { label: ReactNode; "aria-label"?: never; "aria-labelledby"?: never }
  | { label?: never; "aria-label": string; "aria-labelledby"?: never }
  | { label?: never; "aria-label"?: never; "aria-labelledby": string };

export type SwitchProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "children" | "onChange" | "role" | "type" | "value" | "aria-checked" | "aria-label" | "aria-labelledby"
> &
  SwitchLabelling & {
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
    /** Help text under the label, announced as the switch's description. */
    description?: ReactNode;
    /** Classes for the wrapper around switch, label and description. */
    containerClassName?: string;
    ref?: Ref<HTMLButtonElement>;
  };

/**
 * An on/off setting that applies at once (WAI-ARIA switch pattern): a
 * `button` with `role="switch"`, toggled by click, Space or Enter. A visible
 * `label` becomes its accessible name; without one, pass `aria-label` or
 * `aria-labelledby`.
 */
export function Switch({
  checked,
  onCheckedChange,
  label,
  description,
  containerClassName,
  id,
  className,
  disabled,
  onClick,
  ref,
  "aria-describedby": describedBy,
  ...rest
}: SwitchProps) {
  const autoId = useId();
  const switchId = id ?? autoId;
  const descriptionId = description ? `${switchId}-description` : undefined;

  const control = (
    <button
      ref={ref}
      {...rest}
      id={switchId}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-describedby={cx(describedBy, descriptionId) || undefined}
      disabled={disabled}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) onCheckedChange(!checked);
      }}
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-full max-md:min-h-11 max-md:min-w-11",
        "disabled:cursor-not-allowed disabled:opacity-60",
        focusRing,
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cx(
          // A transparent border still draws in forced-colors mode.
          "relative inline-flex h-5 w-9 items-center rounded-full border border-transparent p-0.5 transition-colors",
          checked ? "bg-accent" : "bg-border-strong",
        )}
      >
        <span
          className={cx(
            "h-3.5 w-3.5 rounded-full shadow-sm transition-transform forced-colors:bg-[ButtonText]",
            checked ? "translate-x-4 bg-text-on-accent" : "translate-x-0 bg-bg-primary",
          )}
        />
      </span>
    </button>
  );

  if (!label && !description) return control;
  return (
    <div className={cx("flex gap-2", description ? "items-start" : "items-center", containerClassName)}>
      {control}
      <span className="min-w-0">
        {label && (
          <label htmlFor={switchId} className="block text-body text-text-primary">
            {label}
          </label>
        )}
        {description && (
          <span id={descriptionId} className={hintClasses}>
            {description}
          </span>
        )}
      </span>
    </div>
  );
}
