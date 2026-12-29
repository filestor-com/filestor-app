"use client";

import type { ChangeEvent, SyntheticEvent } from "react";
import { Check } from "lucide-react";
import { cx, focusRing } from "@/components/ui/styles";

interface SelectionCheckboxProps {
  checked: boolean;
  label: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  className?: string;
}

const stop = (event: SyntheticEvent) => event.stopPropagation();

/**
 * A row's selection checkbox: the shared control outline (`border-strong`,
 * at least 3:1 on every row background), the accent when checked and the
 * shared focus ring, which turns `text-on-selected` on a selected row. Its
 * label is the touch target — 44 px below 768 px — and a press on it never
 * reaches the row, which has its own click selection.
 */
export function SelectionCheckbox({ checked, label, onChange, className = "" }: SelectionCheckboxProps) {
  return (
    <label
      onPointerDown={stop}
      onClick={stop}
      onDoubleClick={stop}
      className={cx(
        "inline-flex shrink-0 cursor-pointer items-center justify-center max-md:min-h-11 max-md:min-w-11",
        className,
      )}
    >
      <span className="relative inline-flex items-center justify-center">
        <input
          type="checkbox"
          aria-label={label}
          checked={checked}
          onChange={onChange}
          className={cx(
            "peer h-4 w-4 cursor-pointer appearance-none rounded-[4px] border border-border-strong bg-bg-primary transition-colors",
            "checked:border-accent checked:bg-accent",
            // On a selected row high contrast selects with the accent's yellow,
            // so the box there takes `text-on-selected` (§ 3.2, § 3.5). Written
            // out in full: Tailwind finds classes by scanning the source.
            "[[data-theme=high-contrast]_[data-selected=true]_&]:border-text-on-selected",
            "[[data-theme=high-contrast]_[data-selected=true]_&]:checked:bg-text-on-selected",
            focusRing,
          )}
        />
        <Check
          size={12}
          strokeWidth={3}
          aria-hidden="true"
          className={cx(
            "pointer-events-none absolute hidden text-text-on-accent peer-checked:block",
            "[[data-theme=high-contrast]_[data-selected=true]_&]:text-bg-selected",
          )}
        />
      </span>
    </label>
  );
}
