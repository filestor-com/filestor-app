"use client";

import { useRef, useState } from "react";
import { Search } from "lucide-react";
import { useSearchPaletteLauncher } from "@/components/search/search-palette";
import { KeyCombo } from "@/components/ui/kbd";
import { cx, fieldFocusRing } from "@/components/ui/styles";

/** Transfer typed or pasted text to the dialog. Focus alone does not open
 *  it, so Escape can give focus back here and Tab can pass through. */
export function WorkspaceSearch() {
  const launcher = useSearchPaletteLauncher();
  const composing = useRef(false);
  const [draft, setDraft] = useState("");
  if (!launcher) return null;

  const transfer = (field: HTMLInputElement) => {
    if (composing.current) return;
    setDraft("");
    launcher.open(field, { initialTerm: field.value });
  };

  return (
    <div className="relative min-w-0 max-w-xl flex-1">
      <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-text-muted md:left-3" />
      <input
        type="search"
        aria-label="Search workspace"
        aria-keyshortcuts={launcher.shortcut}
        aria-haspopup="dialog"
        autoComplete="off"
        placeholder="Search"
        value={draft}
        onClick={(event) => transfer(event.currentTarget)}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(event) => {
          composing.current = false;
          if (event.currentTarget.value) transfer(event.currentTarget);
          else setDraft("");
        }}
        onChange={(event) => {
          if (composing.current) setDraft(event.currentTarget.value);
          else transfer(event.currentTarget);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            transfer(event.currentTarget);
          }
        }}
        className={cx(
          "h-8 w-full min-w-0 rounded-[var(--radius-input)] border border-border bg-bg-primary pl-7 pr-1 text-base text-text-primary placeholder:text-text-secondary hover:border-border-strong max-md:min-h-11 md:pl-9 md:pr-20 md:text-control",
          fieldFocusRing,
        )}
      />
      <span aria-hidden="true" className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 max-md:hidden">
        <KeyCombo shortcut={launcher.shortcut} />
      </span>
    </div>
  );
}
