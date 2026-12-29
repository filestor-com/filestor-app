import type { HTMLAttributes } from "react";
import { cx } from "./styles";

/**
 * Status colors appear only with words ("Online", "current"), so a badge
 * always carries text; tone never carries the meaning alone.
 */
export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";

// Text tokens on bg-hover and accent on accent-soft are the 4.5:1 pairs
// tests/themes.test.ts checks in every theme.
const toneClasses: Record<BadgeTone, string> = {
  neutral: "bg-bg-hover text-text-secondary",
  accent: "bg-accent-soft text-accent",
  success: "bg-bg-hover text-success",
  warning: "bg-bg-hover text-warning",
  danger: "bg-bg-hover text-danger",
};

export function Badge({
  tone = "neutral",
  className,
  ...rest
}: HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-meta font-medium",
        toneClasses[tone],
        className,
      )}
      {...rest}
    />
  );
}
