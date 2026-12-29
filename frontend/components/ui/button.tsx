import type { ButtonHTMLAttributes, Ref } from "react";
import { controlHeight, cx, focusRing, touchTarget, type ControlSize } from "./styles";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = ControlSize;

const variantClasses: Record<ButtonVariant, string> = {
  // Primary and danger fills use their text-on-* tokens, never a fixed white.
  primary: "bg-accent text-text-on-accent not-disabled:hover:bg-accent-hover",
  secondary: "border border-border bg-bg-primary text-text-primary not-disabled:hover:bg-bg-hover",
  ghost: "text-text-secondary not-disabled:hover:bg-bg-hover not-disabled:hover:text-text-primary",
  danger: "bg-danger text-text-on-danger not-disabled:hover:bg-danger/90",
};

const paddingClasses: Record<ButtonSize, string> = {
  sm: "px-3",
  md: "px-4",
  lg: "px-4",
};

const buttonBase = cx(
  "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-button)]",
  "text-control font-medium transition-colors",
  "disabled:cursor-not-allowed disabled:opacity-60",
  focusRing,
);

/**
 * Button classes, for a link that should look like a button (a `next/link`
 * CTA). Prefer `<Button>` for actions.
 */
export function buttonClasses({
  variant = "secondary",
  size = "md",
}: { variant?: ButtonVariant; size?: ButtonSize } = {}): string {
  return cx(buttonBase, variantClasses[variant], controlHeight[size], paddingClasses[size], touchTarget);
}

/**
 * A pressed toggle, shared with `SegmentedControl`: accent-soft fill, accent
 * text and an accent ring, so the state shows without relying on color alone.
 */
export const pressedClasses = "bg-accent-soft text-accent ring-1 ring-inset ring-accent";

/**
 * Classes for an icon-only square button of the given size. A pressed toggle
 * replaces the variant's colors with `pressedClasses`.
 */
export function iconButtonClasses({
  variant = "ghost",
  size = "sm",
  pressed = false,
}: { variant?: ButtonVariant; size?: ButtonSize; pressed?: boolean } = {}): string {
  const square: Record<ButtonSize, string> = { sm: "h-8 w-8", md: "h-9 w-9", lg: "h-10 w-10" };
  return cx(
    buttonBase,
    pressed ? pressedClasses : variantClasses[variant],
    square[size],
    "max-md:min-h-11 max-md:min-w-11",
  );
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** primary / secondary (default) / ghost / danger. */
  variant?: ButtonVariant;
  /** 32, 36 (default) or 40 px; at least 44 px below 768 px. */
  size?: ButtonSize;
  ref?: Ref<HTMLButtonElement>;
};

/**
 * Text button. `type` defaults to `"button"`, so a button inside a form
 * submits only when it says `type="submit"`.
 */
export function Button({ variant, size, type = "button", className, ref, ...rest }: ButtonProps) {
  return <button ref={ref} type={type} className={cx(buttonClasses({ variant, size }), className)} {...rest} />;
}
