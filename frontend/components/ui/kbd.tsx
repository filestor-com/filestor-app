import type { HTMLAttributes } from "react";
import { cx } from "./styles";

/** A key or key combination, e.g. `<Kbd>Delete</Kbd>`. */
export function Kbd({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cx(
        "inline-flex min-w-5 items-center justify-center rounded border border-border bg-bg-secondary px-1 font-sans text-meta leading-4 text-text-secondary",
        className,
      )}
      {...rest}
    />
  );
}

/** How a modifier is printed: the ⌘ glyph for Meta (Cmd on Apple
 *  platforms, the only place the app uses it), "Ctrl" for Control. */
const KEY_LABELS: Record<string, { text: string; title?: string }> = {
  Meta: { text: "⌘", title: "Command" },
  Control: { text: "Ctrl" },
};

/**
 * Renders an `aria-keyshortcuts`-style value ("Control+Shift+A") as one
 * `Kbd` per key: ⌘ K on Apple platforms, Ctrl K elsewhere.
 */
export function KeyCombo({ shortcut, className }: { shortcut: string; className?: string }) {
  const keys = shortcut.split("+").filter(Boolean);
  return (
    <span className={cx("inline-flex items-center gap-0.5", className)}>
      {keys.map((key, index) => {
        const label = KEY_LABELS[key];
        return (
          <Kbd key={`${key}-${index}`} title={label?.title}>
            {label?.text ?? key}
          </Kbd>
        );
      })}
    </span>
  );
}
