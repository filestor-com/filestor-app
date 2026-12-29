import type { ViewMode } from "@/lib/store";
import { cx, focusRing } from "@/components/ui/styles";

export const GRID_LAYOUT = "grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2 p-3 max-sm:grid-cols-2";
export const LIST_LAYOUT = "flex flex-col p-1";
export const GRID_PREVIEW = "flex h-24 w-full items-center justify-center overflow-hidden rounded-[var(--radius-button)] bg-bg-secondary";
export const SELECTION_BAR = "sticky z-20 flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border-subtle bg-accent-soft px-4 py-1.5 shadow-[0_1px_2px_0_var(--color-shadow)] max-md:px-2";

const entry = {
  details: "cursor-pointer border-b border-border-subtle transition-colors",
  list: "flex items-center gap-2 rounded-[var(--radius-button)] px-3 py-1 transition-colors",
  grid: "relative rounded-[var(--radius-panel)] border transition-colors",
};
const drop = {
  details: "bg-accent/10",
  list: "bg-accent/10 ring-1 ring-accent",
  grid: "border-accent bg-accent/10",
};

export function entryClasses(mode: ViewMode, selected: boolean, dragOver = false) {
  return cx(
    entry[mode],
    mode === "grid" && !dragOver && (selected ? "border-transparent" : "border-border-subtle"),
    dragOver ? drop[mode] : selected ? "bg-bg-selected text-text-on-selected" : "hover:bg-bg-hover",
  );
}

export const entryNameClasses = {
  details: cx("flex w-full min-w-0 items-center gap-2 rounded text-left max-md:min-h-11", focusRing),
  list: cx("flex min-w-0 flex-1 items-center gap-2 rounded text-left max-md:min-h-11", focusRing),
  grid: cx("flex w-full flex-col items-center gap-2 rounded-[var(--radius-panel)] p-2 pt-3", focusRing),
};
