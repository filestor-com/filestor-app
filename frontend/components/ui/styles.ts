/**
 * Shared class strings for the controls in `components/ui/`
 * (docs/design/ui-refresh.md § 3.5). Pure strings — no React, no data.
 */

/** Joins class names, skipping falsy parts. */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/**
 * Focus ring: the accent, drawn outside the control. On a selected row — an
 * ancestor with `aria-selected="true"` or `data-selected="true"` — it uses
 * `text-on-selected` instead, since high contrast selects with the accent's
 * yellow and an accent ring would vanish there.
 */
export const focusRing = cx(
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-accent",
  "[[aria-selected=true]_&]:focus-visible:outline-text-on-selected",
  "[[data-selected=true]_&]:focus-visible:outline-text-on-selected",
);

/** The same ring hugging the control, for fields whose border already frames them. */
export const fieldFocusRing = cx(
  "focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-solid focus-visible:outline-accent",
  "[[aria-selected=true]_&]:focus-visible:outline-text-on-selected",
  "[[data-selected=true]_&]:focus-visible:outline-text-on-selected",
);

/** Touch targets are at least 44 × 44 px below the 768 px breakpoint. */
export const touchTarget = "max-md:min-h-11 max-md:min-w-11";

/** Control heights: 32, 36 and 40 px. */
export type ControlSize = "sm" | "md" | "lg";

export const controlHeight: Record<ControlSize, string> = {
  sm: "h-8",
  md: "h-9",
  lg: "h-10",
};

/** Text inputs and selects: `border-strong` outline (≥ 3:1), 8 px radius. */
export const fieldClasses = cx(
  "rounded-[var(--radius-input)] border border-border-strong bg-bg-primary px-3 text-control text-text-primary",
  "placeholder:text-text-muted transition-colors",
  "disabled:cursor-not-allowed disabled:opacity-60",
  "aria-[invalid=true]:border-danger",
  fieldFocusRing,
  touchTarget,
);

export const labelClasses = "mb-1 block text-meta font-medium text-text-secondary";
export const hintClasses = "mt-1 block text-meta text-text-muted";
export const errorClasses = "mt-1 block text-meta text-danger";
