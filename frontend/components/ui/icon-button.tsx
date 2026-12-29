"use client";

import { useEffect, type ButtonHTMLAttributes, type ReactNode, type Ref } from "react";
import { iconButtonClasses, type ButtonSize, type ButtonVariant } from "./button";
import { KeyCombo } from "./kbd";
import { cx } from "./styles";
import { Tooltip } from "./tooltip";

export type IconButtonProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "children" | "aria-label" | "aria-labelledby" | "aria-pressed" | "aria-keyshortcuts" | "title"
> & {
  /**
   * Required: an icon-only button has no visible text, so this is its whole
   * accessible name. The tooltip shows the same words.
   */
  "aria-label": string;
  /** The icon, e.g. `<Trash2 size={16} />`; it is hidden from assistive tech. */
  icon: ReactNode;
  /** ghost (default) / secondary / primary / danger. */
  variant?: ButtonVariant;
  /** 32 (default), 36 or 40 px square; at least 44 px below 768 px. */
  size?: ButtonSize;
  /** For a toggle (e.g. a panel switch): sets `aria-pressed`. */
  pressed?: boolean;
  /**
   * A keyboard shortcut that already triggers the same action, in
   * `aria-keyshortcuts` syntax ("Delete", "Control+A"). Exposed as
   * `aria-keyshortcuts` and shown as keys in the tooltip.
   */
  shortcut?: string;
  /** Show the label in a hover/focus tooltip (default true). */
  tooltip?: boolean;
  ref?: Ref<HTMLButtonElement>;
};

/** An icon-only button. The type system and a dev-time check require a label. */
export function IconButton({
  "aria-label": label,
  icon,
  variant,
  size,
  pressed,
  shortcut,
  tooltip = true,
  type = "button",
  className,
  ref,
  ...rest
}: IconButtonProps) {
  const missingLabel = typeof label !== "string" || label.trim() === "";
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" && missingLabel) {
      console.error("IconButton: an icon-only button needs a non-empty aria-label.");
    }
  }, [missingLabel]);

  const button = (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      aria-pressed={pressed}
      aria-keyshortcuts={shortcut}
      className={cx(iconButtonClasses({ variant, size, pressed }), className)}
      {...rest}
    >
      <span aria-hidden="true" className="inline-flex">
        {icon}
      </span>
    </button>
  );

  if (!tooltip) return button;
  return (
    <Tooltip
      // The label is already the accessible name and the shortcut is in
      // aria-keyshortcuts, so the tooltip only repeats them visually.
      describe={false}
      content={
        shortcut ? (
          <span className="inline-flex items-center gap-2">
            {label}
            <KeyCombo shortcut={shortcut} />
          </span>
        ) : (
          label
        )
      }
    >
      {button}
    </Tooltip>
  );
}
