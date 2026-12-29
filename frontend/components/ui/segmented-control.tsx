"use client";

import type { ReactNode } from "react";
import { pressedClasses } from "./button";
import { cx, focusRing } from "./styles";
import { Tooltip } from "./tooltip";

export interface SegmentedOption<T extends string> {
  value: T;
  /** Visible text, or with `iconOnly` the accessible name and tooltip. */
  label: string;
  icon?: ReactNode;
  /** Show only the icon; `label` becomes its `aria-label` and tooltip. */
  iconOnly?: boolean;
}

export interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  /** Names the group, e.g. "View". */
  "aria-label": string;
  /** 32 (default) or 36 px tall. */
  size?: "sm" | "md";
  className?: string;
}

// Segment + 2 px padding + 1 px border on each side = 32 or 36 px overall.
const segmentHeight = { sm: "h-6.5 min-w-6.5", md: "h-7.5 min-w-7.5" } as const;

/**
 * A view switch: a labelled group of `aria-pressed` toggle buttons, exactly
 * one pressed. Each segment is a native button, so Tab moves between them
 * and Enter or Space selects.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  "aria-label": label,
  size = "sm",
  className,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cx(
        "inline-flex items-center gap-0.5 rounded-[var(--radius-button)] border border-border bg-bg-secondary p-0.5",
        className,
      )}
    >
      {options.map((option) => {
        const pressed = option.value === value;
        const segment = (
          <button
            key={option.value}
            type="button"
            aria-pressed={pressed}
            aria-label={option.iconOnly ? option.label : undefined}
            onClick={() => {
              if (!pressed) onChange(option.value);
            }}
            className={cx(
              "inline-flex items-center justify-center gap-1.5 rounded-[calc(var(--radius-button)-2px)] px-2 text-control font-medium transition-colors",
              "max-md:min-h-11 max-md:min-w-11",
              segmentHeight[size],
              pressed
                ? pressedClasses
                : "text-text-secondary hover:bg-bg-hover hover:text-text-primary",
              focusRing,
            )}
          >
            {option.icon && (
              <span aria-hidden="true" className="inline-flex">
                {option.icon}
              </span>
            )}
            {!option.iconOnly && option.label}
          </button>
        );
        return option.iconOnly ? (
          <Tooltip key={option.value} content={option.label}>
            {segment}
          </Tooltip>
        ) : (
          segment
        );
      })}
    </div>
  );
}
